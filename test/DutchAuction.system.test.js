import { expect } from "chai";
import { network } from "hardhat";

// =============================================================================
// DutchAuction — Full System / End-to-End Test
//
// This test simulates two complete real-world Dutch auction scenarios:
//
// SCENARIO A: Successful sale
//   A seller lists a digital asset starting at 1 ETH.
//   Price drops over time. A buyer watches the price and buys
//   at 0.6 ETH when they feel it's fair. Seller receives ETH,
//   contract ends with zero balance.
//
// SCENARIO B: No sale — auction expires
//   Nobody buys despite the price dropping to the floor.
//   Seller expires the auction and reclaims the asset.
// =============================================================================

describe("DutchAuction — System Test", function () {

    async function fastForward(ethers, seconds) {
        const block = await ethers.provider.getBlock("latest");
        const newTimestamp = block.timestamp + seconds;
        await ethers.provider.send("evm_setNextBlockTimestamp", [newTimestamp]);
        await ethers.provider.send("evm_mine", []);
    }

    // ------------------------------------------------------------------
    // SCENARIO A: Successful sale
    // ------------------------------------------------------------------
    it("Scenario A: should complete a successful sale with price decay", async function () {

        const { ethers } = await network.getOrCreate();
        const [seller, buyer1, buyer2] = await ethers.getSigners();

        console.log("\n--- SCENARIO A: Successful Dutch Auction Sale ---\n");

        // ------------------------------------------------------------------
        // PHASE 1: Deploy
        // Start: 1 ETH, Floor: 0.1 ETH, Drops 0.01 ETH/sec, 90 sec duration
        // ------------------------------------------------------------------
        console.log("Phase 1: Deploying Dutch auction...");

        const DutchAuction = await ethers.getContractFactory("DutchAuction");
        const auction = await DutchAuction.deploy(
            ethers.parseEther("1.0"),
            ethers.parseEther("0.1"),
            ethers.parseEther("0.01"),
            90
        );
        await auction.waitForDeployment();

        expect(await auction.sold()).to.equal(false);
        expect(await auction.expired()).to.equal(false);

        const initialPrice = await auction.getPrice();
        expect(initialPrice).to.be.closeTo(
            ethers.parseEther("1.0"),
            ethers.parseEther("0.05")
        );
        console.log("  ✔ Contract deployed");
        console.log("  ✔ Starting price: ~1.0 ETH");
        console.log("  ✔ Floor price: 0.1 ETH");
        console.log("  ✔ Discount: 0.01 ETH/sec\n");

        // ------------------------------------------------------------------
        // PHASE 2: Price discovery — watch price drop
        // ------------------------------------------------------------------
        console.log("Phase 2: Watching price decay over time...");

        // After 10 seconds: 1.0 - (0.01 * 10) = 0.9 ETH
        await fastForward(ethers, 10);
        const priceAt10s = await auction.getPrice();
        expect(priceAt10s).to.be.closeTo(ethers.parseEther("0.9"), ethers.parseEther("0.05"));
        console.log("  ✔ After 10s: price ~", ethers.formatEther(priceAt10s), "ETH");

        // After 30 seconds: 1.0 - (0.01 * 30) = 0.7 ETH
        await fastForward(ethers, 20); // 30s total
        const priceAt30s = await auction.getPrice();
        expect(priceAt30s).to.be.closeTo(ethers.parseEther("0.7"), ethers.parseEther("0.05"));
        console.log("  ✔ After 30s: price ~", ethers.formatEther(priceAt30s), "ETH");

        // After 40 seconds: 1.0 - (0.01 * 40) = 0.6 ETH — buyer decides to buy
        await fastForward(ethers, 10); // 40s total
        const priceAt40s = await auction.getPrice();
        expect(priceAt40s).to.be.closeTo(ethers.parseEther("0.6"), ethers.parseEther("0.05"));
        console.log("  ✔ After 40s: price ~", ethers.formatEther(priceAt40s), "ETH — buyer decides to buy!\n");

        // ------------------------------------------------------------------
        // PHASE 3: Buyer purchases at current price
        // ------------------------------------------------------------------
        console.log("Phase 3: Buyer1 purchasing at current price...");

        const currentPrice = await auction.getPrice();
        const buyer1BalanceBefore = await ethers.provider.getBalance(buyer1.address);
        const sellerBalanceBefore = await ethers.provider.getBalance(seller.address);

        // Buyer sends slightly more than needed (simulating real-world overpayment)
        const tx = await auction.connect(buyer1).buy({
            value: ethers.parseEther("0.7") // overpaying slightly
        });
        const receipt = await tx.wait();
        const gasUsed = receipt.gasUsed * receipt.gasPrice;

        const buyer1BalanceAfter = await ethers.provider.getBalance(buyer1.address);
        const sellerBalanceAfter = await ethers.provider.getBalance(seller.address);

        // Buyer paid exactly currentPrice (overpayment refunded)
        expect(buyer1BalanceAfter).to.be.closeTo(
            buyer1BalanceBefore - currentPrice - gasUsed,
            ethers.parseEther("0.01")
        );
        console.log("  ✔ Buyer1 purchased successfully");
        console.log("  ✔ Buyer1 paid:", ethers.formatEther(currentPrice), "ETH (excess refunded)");

        // Seller received the exact sale price
        expect(sellerBalanceAfter).to.be.closeTo(
            sellerBalanceBefore + currentPrice,
            ethers.parseEther("0.01")
        );
        console.log("  ✔ Seller received:", ethers.formatEther(currentPrice), "ETH\n");

        // ------------------------------------------------------------------
        // PHASE 4: Post-sale verification
        // ------------------------------------------------------------------
        console.log("Phase 4: Post-sale verification...");

        expect(await auction.sold()).to.equal(true);
        expect(await auction.getPrice()).to.equal(0);
        expect(await auction.getContractBalance()).to.equal(0);

        // Nobody else can buy
        let doubleByFailed = false;
        try {
            await auction.connect(buyer2).buy({ value: ethers.parseEther("1.0") });
        } catch {
            doubleByFailed = true;
        }
        expect(doubleByFailed).to.equal(true);

        console.log("  ✔ sold flag is true");
        console.log("  ✔ getPrice() returns 0");
        console.log("  ✔ Contract holds 0 ETH");
        console.log("  ✔ Second buyer correctly rejected");
        console.log("\n--- SCENARIO A PASSED ---\n");
    });

    // ------------------------------------------------------------------
    // SCENARIO B: No sale — auction expires
    // ------------------------------------------------------------------
    it("Scenario B: should handle expiry correctly when nobody buys", async function () {

        const { ethers } = await network.getOrCreate();
        const [seller, buyer1] = await ethers.getSigners();

        console.log("\n--- SCENARIO B: Dutch Auction Expiry (No Sale) ---\n");

        // ------------------------------------------------------------------
        // PHASE 1: Deploy
        // ------------------------------------------------------------------
        console.log("Phase 1: Deploying auction...");

        const DutchAuction = await ethers.getContractFactory("DutchAuction");
        const auction = await DutchAuction.deploy(
            ethers.parseEther("1.0"),
            ethers.parseEther("0.1"),
            ethers.parseEther("0.01"),
            90
        );
        await auction.waitForDeployment();
        console.log("  ✔ Auction deployed\n");

        // ------------------------------------------------------------------
        // PHASE 2: Price drops to floor — nobody buys
        // ------------------------------------------------------------------
        console.log("Phase 2: Price drops to floor, nobody buys...");

        await fastForward(ethers, 91); // Past expiry time

        const priceAtExpiry = await auction.getPrice();
        expect(priceAtExpiry).to.equal(ethers.parseEther("0.1")); // at floor
        console.log("  ✔ Price at floor: 0.1 ETH");
        console.log("  ✔ Time expired — no buyer stepped in\n");

        // ------------------------------------------------------------------
        // PHASE 3: Buyer tries to buy after expiry — should fail
        // ------------------------------------------------------------------
        console.log("Phase 3: Late buyer tries to purchase (should fail)...");

        let lateBuyFailed = false;
        try {
            await auction.connect(buyer1).buy({ value: ethers.parseEther("0.1") });
        } catch {
            lateBuyFailed = true;
        }
        expect(lateBuyFailed).to.equal(true);
        console.log("  ✔ Late buy correctly rejected\n");

        // ------------------------------------------------------------------
        // PHASE 4: Seller expires the auction
        // ------------------------------------------------------------------
        console.log("Phase 4: Seller calling expire()...");

        await auction.connect(seller).expire();

        expect(await auction.expired()).to.equal(true);
        expect(await auction.sold()).to.equal(false);
        expect(await auction.getPrice()).to.equal(0);
        expect(await auction.getContractBalance()).to.equal(0);

        console.log("  ✔ Auction expired successfully");
        console.log("  ✔ sold is false — no sale happened");
        console.log("  ✔ Contract holds 0 ETH");
        console.log("\n--- SCENARIO B PASSED ---\n");
    });
});
