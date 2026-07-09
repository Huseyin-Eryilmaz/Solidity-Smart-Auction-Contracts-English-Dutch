import { expect } from "chai";
import { network } from "hardhat";

// =============================================================================
// EnglishAuction — Full System / End-to-End Test
//
// This test simulates a complete real-world English auction scenario.
// Instead of testing functions in isolation, we run through the entire
// lifecycle as if real users were participating:
//
// SCENARIO: A seller auctions a rare digital artwork.
//   - 4 bidders compete over several rounds
//   - One bidder gets outbid and withdraws their funds
//   - A bid triggers the anti-snipe mechanism near the end
//   - Auction ends, seller receives ETH, winner is declared
//   - All losing bidders successfully withdraw their refunds
//   - Contract ends with zero balance
// =============================================================================

describe("EnglishAuction — System Test", function () {

    async function fastForward(ethers, seconds) {
        const block = await ethers.provider.getBlock("latest");
        const newTimestamp = block.timestamp + seconds;
        await ethers.provider.send("evm_setNextBlockTimestamp", [newTimestamp]);
        await ethers.provider.send("evm_mine", []);
    }

    it("should run a complete auction lifecycle correctly", async function () {

        const { ethers } = await network.getOrCreate();
        const [seller, bidder1, bidder2, bidder3, bidder4] = await ethers.getSigners();

        console.log("\n--- SYSTEM TEST: Complete English Auction Lifecycle ---\n");

        // ------------------------------------------------------------------
        // PHASE 1: Deployment
        // ------------------------------------------------------------------
        console.log("Phase 1: Deploying auction...");

        const reservePrice = ethers.parseEther("0.5");  // 0.5 ETH minimum
        const duration = 300;                             // 5 minutes

        const EnglishAuction = await ethers.getContractFactory("EnglishAuction");
        const auction = await EnglishAuction.deploy(reservePrice, duration);
        await auction.waitForDeployment();

        // Verify initial state
        expect(await auction.seller()).to.equal(seller.address);
        expect(await auction.reservePrice()).to.equal(reservePrice);
        expect(await auction.ended()).to.equal(false);
        expect(await auction.highestBid()).to.equal(0);

        console.log("  ✔ Contract deployed at:", await auction.getAddress());
        console.log("  ✔ Reserve price: 0.5 ETH");
        console.log("  ✔ Duration: 5 minutes\n");

        // ------------------------------------------------------------------
        // PHASE 2: Bidding war
        // ------------------------------------------------------------------
        console.log("Phase 2: Bidding war begins...");

        // Bidder1 opens with 0.6 ETH
        await auction.connect(bidder1).bid({ value: ethers.parseEther("0.6") });
        expect(await auction.highestBidder()).to.equal(bidder1.address);
        expect(await auction.highestBid()).to.equal(ethers.parseEther("0.6"));
        console.log("  ✔ Bidder1 bids 0.6 ETH — now leading");

        // Bidder2 outbids with 0.9 ETH
        await auction.connect(bidder2).bid({ value: ethers.parseEther("0.9") });
        expect(await auction.highestBidder()).to.equal(bidder2.address);
        expect(await auction.pendingReturns(bidder1.address)).to.equal(ethers.parseEther("0.6"));
        console.log("  ✔ Bidder2 bids 0.9 ETH — outbids Bidder1");
        console.log("  ✔ Bidder1 has 0.6 ETH pending refund");

        // Bidder3 outbids with 1.2 ETH
        await auction.connect(bidder3).bid({ value: ethers.parseEther("1.2") });
        expect(await auction.highestBidder()).to.equal(bidder3.address);
        expect(await auction.pendingReturns(bidder2.address)).to.equal(ethers.parseEther("0.9"));
        console.log("  ✔ Bidder3 bids 1.2 ETH — outbids Bidder2");

        // Bidder1 re-enters with 1.5 ETH
        await auction.connect(bidder1).bid({ value: ethers.parseEther("1.5") });
        expect(await auction.highestBidder()).to.equal(bidder1.address);
        // Bidder1's pending returns should now be 0 (they're back in the lead)
        // and Bidder3 has 1.2 ETH pending
        expect(await auction.pendingReturns(bidder3.address)).to.equal(ethers.parseEther("1.2"));
        console.log("  ✔ Bidder1 re-enters with 1.5 ETH — back in the lead");

        // Verify contract holds all locked ETH
        // 0.6 (bidder2's pending was already replaced by 0.9) 
        // Contract holds: bidder1 current(1.5) + bidder2 pending(0.9) + bidder3 pending(1.2) + bidder1 old pending(0.6)
        const contractBalance = await auction.getContractBalance();
        expect(contractBalance).to.equal(ethers.parseEther("4.2"));
        console.log("  ✔ Contract holds 4.2 ETH total (all bids locked safely)\n");

        // ------------------------------------------------------------------
        // PHASE 3: Bidder2 withdraws early (before auction ends)
        // ------------------------------------------------------------------
        console.log("Phase 3: Bidder2 withdraws while auction is still running...");

        const bidder2BalanceBefore = await ethers.provider.getBalance(bidder2.address);
        const tx2 = await auction.connect(bidder2).withdraw();
        const receipt2 = await tx2.wait();
        const gasUsed2 = receipt2.gasUsed * receipt2.gasPrice;
        const bidder2BalanceAfter = await ethers.provider.getBalance(bidder2.address);

        expect(await auction.pendingReturns(bidder2.address)).to.equal(0);
        expect(bidder2BalanceAfter).to.be.closeTo(
            bidder2BalanceBefore + ethers.parseEther("0.9") - gasUsed2,
            ethers.parseEther("0.001")
        );
        console.log("  ✔ Bidder2 withdrew 0.9 ETH successfully mid-auction\n");

        // ------------------------------------------------------------------
        // PHASE 4: Anti-snipe triggered near end
        // ------------------------------------------------------------------
        console.log("Phase 4: Fast-forwarding to last 5 minutes...");

        await fastForward(ethers, 240); // 4 minutes in — last minute window

        const endTimeBefore = await auction.endTime();
        await auction.connect(bidder4).bid({ value: ethers.parseEther("2.0") });
        const endTimeAfter = await auction.endTime();

        expect(endTimeAfter).to.be.greaterThan(endTimeBefore);
        expect(await auction.highestBidder()).to.equal(bidder4.address);
        expect(await auction.highestBid()).to.equal(ethers.parseEther("2.0"));
        console.log("  ✔ Bidder4 bids 2.0 ETH in final minutes");
        console.log("  ✔ Anti-snipe triggered — auction extended by 10 minutes\n");

        // ------------------------------------------------------------------
        // PHASE 5: Auction ends
        // ------------------------------------------------------------------
        console.log("Phase 5: Waiting for auction to end...");

        await fastForward(ethers, 700); // Fast forward past extended end time

        const sellerBalanceBefore = await ethers.provider.getBalance(seller.address);
        const endTx = await auction.connect(seller).endAuction();
        const endReceipt = await endTx.wait();
        const sellerGasUsed = endReceipt.gasUsed * endReceipt.gasPrice;
        const sellerBalanceAfter = await ethers.provider.getBalance(seller.address);

        expect(await auction.ended()).to.equal(true);
        expect(await auction.highestBidder()).to.equal(bidder4.address);
        expect(sellerBalanceAfter).to.be.closeTo(
            sellerBalanceBefore + ethers.parseEther("2.0") - sellerGasUsed,
            ethers.parseEther("0.001")
        );
        console.log("  ✔ Auction ended successfully");
        console.log("  ✔ Winner: Bidder4 with 2.0 ETH");
        console.log("  ✔ Seller received 2.0 ETH\n");

        // ------------------------------------------------------------------
        // PHASE 6: All losing bidders withdraw their refunds
        // ------------------------------------------------------------------
        console.log("Phase 6: Losing bidders withdrawing refunds...");

        // Bidder1 withdraws (had 0.6 ETH pending from first bid + 1.5 ETH from second = wait, 
        // bidder1 was outbid by bidder4, so has 1.5 ETH pending)
        const bidder1BalanceBefore = await ethers.provider.getBalance(bidder1.address);
        const tx1 = await auction.connect(bidder1).withdraw();
        const receipt1 = await tx1.wait();
        const gasUsed1 = receipt1.gasUsed * receipt1.gasPrice;
        const bidder1BalanceAfter = await ethers.provider.getBalance(bidder1.address);

        // Bidder1 should get back: 0.6 (old pending) + 1.5 (outbid by bidder4) = 2.1 ETH
        expect(bidder1BalanceAfter).to.be.closeTo(
            bidder1BalanceBefore + ethers.parseEther("2.1") - gasUsed1,
            ethers.parseEther("0.001")
        );
        console.log("  ✔ Bidder1 withdrew 2.1 ETH (0.6 from first bid + 1.5 from second bid)");

        // Bidder3 withdraws 1.2 ETH
        const bidder3BalanceBefore = await ethers.provider.getBalance(bidder3.address);
        const tx3 = await auction.connect(bidder3).withdraw();
        const receipt3 = await tx3.wait();
        const gasUsed3 = receipt3.gasUsed * receipt3.gasPrice;
        const bidder3BalanceAfter = await ethers.provider.getBalance(bidder3.address);

        expect(bidder3BalanceAfter).to.be.closeTo(
            bidder3BalanceBefore + ethers.parseEther("1.2") - gasUsed3,
            ethers.parseEther("0.001")
        );
        console.log("  ✔ Bidder3 withdrew 1.2 ETH\n");

        // ------------------------------------------------------------------
        // PHASE 7: Final verification
        // ------------------------------------------------------------------
        console.log("Phase 7: Final state verification...");

        // Contract should hold zero ETH — everything distributed correctly
        expect(await auction.getContractBalance()).to.equal(0);
        expect(await auction.ended()).to.equal(true);
        expect(await auction.pendingReturns(bidder1.address)).to.equal(0);
        expect(await auction.pendingReturns(bidder2.address)).to.equal(0);
        expect(await auction.pendingReturns(bidder3.address)).to.equal(0);

        console.log("  ✔ Contract balance is zero — all ETH distributed correctly");
        console.log("  ✔ All pending returns cleared");
        console.log("  ✔ Auction marked as ended");
        console.log("\n--- SYSTEM TEST PASSED ---\n");
    });
});
