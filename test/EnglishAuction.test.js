import { expect } from "chai";
import { network } from "hardhat";

describe("EnglishAuction", function () {

    async function deployAuction(reservePrice = "0.1", duration = 300) {
        const { ethers } = await network.getOrCreate();
        const [seller, bidder1, bidder2, bidder3] = await ethers.getSigners();

        const EnglishAuction = await ethers.getContractFactory("EnglishAuction");
        const auction = await EnglishAuction.deploy(
            ethers.parseEther(reservePrice),
            duration
        );
        await auction.waitForDeployment();

        return { auction, seller, bidder1, bidder2, bidder3, ethers };
    }

    // Fast forward by getting current block timestamp and setting next block
    // to current + seconds. This is the most reliable method in Hardhat 3.
    async function fastForward(ethers, seconds) {
        const block = await ethers.provider.getBlock("latest");
        const newTimestamp = block.timestamp + seconds;
        await ethers.provider.send("evm_setNextBlockTimestamp", [newTimestamp]);
        await ethers.provider.send("evm_mine", []);
    }

    // =========================================================================
    // 1. DEPLOYMENT
    // =========================================================================
    describe("Deployment", function () {

        it("should set the seller correctly", async function () {
            const { auction, seller } = await deployAuction();
            expect(await auction.seller()).to.equal(seller.address);
        });

        it("should set the reserve price correctly", async function () {
            const { auction, ethers } = await deployAuction();
            expect(await auction.reservePrice()).to.equal(ethers.parseEther("0.1"));
        });

        it("should start with no highest bidder", async function () {
            const { auction } = await deployAuction();
            expect(await auction.highestBidder()).to.equal(
                "0x0000000000000000000000000000000000000000"
            );
        });

        it("should start with zero highest bid", async function () {
            const { auction } = await deployAuction();
            expect(await auction.highestBid()).to.equal(0);
        });

        it("should start with ended = false", async function () {
            const { auction } = await deployAuction();
            expect(await auction.ended()).to.equal(false);
        });

        it("should set end time in the future", async function () {
            const { auction, ethers } = await deployAuction();
            const endTime = await auction.endTime();
            const block = await ethers.provider.getBlock("latest");
            expect(endTime).to.be.greaterThan(block.timestamp);
        });

        it("should revert if reserve price is zero", async function () {
            const { ethers } = await deployAuction();
            const EnglishAuction = await ethers.getContractFactory("EnglishAuction");
            await expect(
                EnglishAuction.deploy(0, 300)
            ).to.be.revertedWith("Reserve price must be greater than zero");
        });

        it("should revert if duration is zero", async function () {
            const { ethers } = await deployAuction();
            const EnglishAuction = await ethers.getContractFactory("EnglishAuction");
            await expect(
                EnglishAuction.deploy(ethers.parseEther("0.1"), 0)
            ).to.be.revertedWith("Duration must be greater than zero");
        });
    });

    // =========================================================================
    // 2. BIDDING
    // =========================================================================
    describe("Bidding", function () {

        it("should accept a valid bid above reserve price", async function () {
            const { auction, bidder1, ethers } = await deployAuction();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.5") });
            expect(await auction.highestBid()).to.equal(ethers.parseEther("0.5"));
        });

        it("should update highest bidder after valid bid", async function () {
            const { auction, bidder1, ethers } = await deployAuction();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.5") });
            expect(await auction.highestBidder()).to.equal(bidder1.address);
        });

        it("should accept bid at exactly reserve price", async function () {
            const { auction, bidder1, ethers } = await deployAuction();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.1") });
            expect(await auction.highestBid()).to.equal(ethers.parseEther("0.1"));
        });

        it("should credit previous highest bidder when outbid", async function () {
            const { auction, bidder1, bidder2, ethers } = await deployAuction();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.5") });
            await auction.connect(bidder2).bid({ value: ethers.parseEther("0.8") });
            expect(await auction.pendingReturns(bidder1.address)).to.equal(
                ethers.parseEther("0.5")
            );
        });

        it("should update highest bidder after outbid", async function () {
            const { auction, bidder1, bidder2, ethers } = await deployAuction();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.5") });
            await auction.connect(bidder2).bid({ value: ethers.parseEther("0.8") });
            expect(await auction.highestBidder()).to.equal(bidder2.address);
            expect(await auction.highestBid()).to.equal(ethers.parseEther("0.8"));
        });

        it("should hold ETH in contract after bid", async function () {
            const { auction, bidder1, ethers } = await deployAuction();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.5") });
            expect(await auction.getContractBalance()).to.equal(ethers.parseEther("0.5"));
        });

        it("should hold combined ETH after multiple bids", async function () {
            const { auction, bidder1, bidder2, ethers } = await deployAuction();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.5") });
            await auction.connect(bidder2).bid({ value: ethers.parseEther("0.8") });
            expect(await auction.getContractBalance()).to.equal(ethers.parseEther("1.3"));
        });

        it("should revert if bid is below reserve price", async function () {
            const { auction, bidder1, ethers } = await deployAuction();
            await expect(
                auction.connect(bidder1).bid({ value: ethers.parseEther("0.05") })
            ).to.be.revertedWith("Bid is below the reserve price");
        });

        it("should revert if bid is not higher than current highest", async function () {
            const { auction, bidder1, bidder2, ethers } = await deployAuction();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.5") });
            await expect(
                auction.connect(bidder2).bid({ value: ethers.parseEther("0.5") })
            ).to.be.revertedWith("Bid must be higher than current highest bid");
        });

        it("should revert if bid is zero", async function () {
            const { auction, bidder1 } = await deployAuction();
            await expect(
                auction.connect(bidder1).bid({ value: 0 })
            ).to.be.revertedWith("Bid is below the reserve price");
        });
    });

    // =========================================================================
    // 3. ANTI-SNIPING
    // =========================================================================
    describe("Anti-sniping", function () {

        it("should reset end time when bid placed in last 10 minutes", async function () {
            const { auction, bidder1, ethers } = await deployAuction("0.1", 300);

            await fastForward(ethers, 240);

            const endTimeBefore = await auction.endTime();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.5") });
            const endTimeAfter = await auction.endTime();
            const block = await ethers.provider.getBlock("latest");

            expect(endTimeAfter).to.be.greaterThan(endTimeBefore);
            expect(Number(endTimeAfter) - block.timestamp).to.be.closeTo(600, 5);
        });

        it("should not extend end time when bid is placed early", async function () {
            const { auction, bidder1, ethers } = await deployAuction("0.1", 3600);
            const endTimeBefore = await auction.endTime();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.5") });
            const endTimeAfter = await auction.endTime();
            expect(endTimeAfter).to.equal(endTimeBefore);
        });
    });

    // =========================================================================
    // 4. WITHDRAWAL
    // =========================================================================
    describe("Withdrawal", function () {

        it("should allow outbid bidder to withdraw", async function () {
            const { auction, bidder1, bidder2, ethers } = await deployAuction();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.5") });
            await auction.connect(bidder2).bid({ value: ethers.parseEther("0.8") });

            const balanceBefore = await ethers.provider.getBalance(bidder1.address);
            const tx = await auction.connect(bidder1).withdraw();
            const receipt = await tx.wait();
            const gasUsed = receipt.gasUsed * receipt.gasPrice;
            const balanceAfter = await ethers.provider.getBalance(bidder1.address);

            expect(balanceAfter).to.be.closeTo(
                balanceBefore + ethers.parseEther("0.5") - gasUsed,
                ethers.parseEther("0.001")
            );
        });

        it("should zero out pending returns after withdrawal", async function () {
            const { auction, bidder1, bidder2, ethers } = await deployAuction();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.5") });
            await auction.connect(bidder2).bid({ value: ethers.parseEther("0.8") });
            await auction.connect(bidder1).withdraw();
            expect(await auction.pendingReturns(bidder1.address)).to.equal(0);
        });

        it("should revert if nothing to withdraw", async function () {
            const { auction, bidder1 } = await deployAuction();
            await expect(
                auction.connect(bidder1).withdraw()
            ).to.be.revertedWith("Nothing to withdraw");
        });
    });

    // =========================================================================
    // 5. END AUCTION
    // =========================================================================
    describe("End Auction", function () {

        it("should allow seller to end auction after time expires", async function () {
            const { auction, seller, bidder1, ethers } = await deployAuction();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.5") });
            await fastForward(ethers, 700);
            await auction.connect(seller).endAuction();
            expect(await auction.ended()).to.equal(true);
        });

        it("should transfer winning ETH to seller", async function () {
            const { auction, seller, bidder1, ethers } = await deployAuction();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.5") });
            await fastForward(ethers, 700);

            const sellerBalanceBefore = await ethers.provider.getBalance(seller.address);
            const tx = await auction.connect(seller).endAuction();
            const receipt = await tx.wait();
            const gasUsed = receipt.gasUsed * receipt.gasPrice;
            const sellerBalanceAfter = await ethers.provider.getBalance(seller.address);

            expect(sellerBalanceAfter).to.be.closeTo(
                sellerBalanceBefore + ethers.parseEther("0.5") - gasUsed,
                ethers.parseEther("0.001")
            );
        });

        it("should handle auction with no bids gracefully", async function () {
            const { auction, seller, ethers } = await deployAuction();
            await fastForward(ethers, 700);
            await auction.connect(seller).endAuction();
            expect(await auction.ended()).to.equal(true);
        });

        it("should revert if ended before time expires", async function () {
            const { auction, seller } = await deployAuction();
            await expect(
                auction.connect(seller).endAuction()
            ).to.be.revertedWith("Auction is still running");
        });

        it("should revert if non-seller tries to end auction", async function () {
            const { auction, bidder1, ethers } = await deployAuction();
            await fastForward(ethers, 700);
            await expect(
                auction.connect(bidder1).endAuction()
            ).to.be.revertedWith("Only the seller can call this");
        });

        it("should revert if endAuction called twice", async function () {
            const { auction, seller, bidder1, ethers } = await deployAuction();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.5") });
            await fastForward(ethers, 700);
            await auction.connect(seller).endAuction();
            await expect(
                auction.connect(seller).endAuction()
            ).to.be.revertedWith("Auction was already finalized");
        });
    });

    // =========================================================================
    // 6. HELPER FUNCTIONS
    // =========================================================================
    describe("Helper functions", function () {

        it("should return positive time left at start", async function () {
            const { auction } = await deployAuction();
            expect(await auction.getTimeLeft()).to.be.greaterThan(0);
        });

        it("should return zero time left after expiry", async function () {
            const { auction, ethers } = await deployAuction();
            await fastForward(ethers, 700);
            expect(await auction.getTimeLeft()).to.equal(0);
        });

        it("should return correct contract balance", async function () {
            const { auction, bidder1, ethers } = await deployAuction();
            await auction.connect(bidder1).bid({ value: ethers.parseEther("0.5") });
            expect(await auction.getContractBalance()).to.equal(ethers.parseEther("0.5"));
        });

        it("should revert direct ETH transfer", async function () {
            const { auction, bidder1, ethers } = await deployAuction();
            await expect(
                bidder1.sendTransaction({
                    to: await auction.getAddress(),
                    value: ethers.parseEther("0.5")
                })
            ).to.be.revert(ethers);
        });
    });
});
