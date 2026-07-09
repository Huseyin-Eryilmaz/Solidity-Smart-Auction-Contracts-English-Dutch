import { expect } from "chai";
import { network } from "hardhat";

describe("DutchAuction", function () {

    async function deployAuction(
        startingPrice = "1.0",
        floorPrice    = "0.1",
        discountRate  = "0.01",
        duration      = 90
    ) {
        const { ethers } = await network.getOrCreate();
        const [seller, buyer1, buyer2] = await ethers.getSigners();

        const DutchAuction = await ethers.getContractFactory("DutchAuction");
        const auction = await DutchAuction.deploy(
            ethers.parseEther(startingPrice),
            ethers.parseEther(floorPrice),
            ethers.parseEther(discountRate),
            duration
        );
        await auction.waitForDeployment();

        return { auction, seller, buyer1, buyer2, ethers };
    }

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

        it("should set starting price correctly", async function () {
            const { auction, ethers } = await deployAuction();
            expect(await auction.startingPrice()).to.equal(ethers.parseEther("1.0"));
        });

        it("should set floor price correctly", async function () {
            const { auction, ethers } = await deployAuction();
            expect(await auction.floorPrice()).to.equal(ethers.parseEther("0.1"));
        });

        it("should set discount rate correctly", async function () {
            const { auction, ethers } = await deployAuction();
            expect(await auction.discountRate()).to.equal(ethers.parseEther("0.01"));
        });

        it("should start with sold = false", async function () {
            const { auction } = await deployAuction();
            expect(await auction.sold()).to.equal(false);
        });

        it("should start with expired = false", async function () {
            const { auction } = await deployAuction();
            expect(await auction.expired()).to.equal(false);
        });

        it("should revert if starting price is below floor price", async function () {
            const { ethers } = await deployAuction();
            const DutchAuction = await ethers.getContractFactory("DutchAuction");
            await expect(
                DutchAuction.deploy(
                    ethers.parseEther("0.05"),
                    ethers.parseEther("0.1"),
                    ethers.parseEther("0.01"),
                    90
                )
            ).to.be.revertedWith("Starting price must be above floor price");
        });

        it("should revert if discount rate is zero", async function () {
            const { ethers } = await deployAuction();
            const DutchAuction = await ethers.getContractFactory("DutchAuction");
            await expect(
                DutchAuction.deploy(
                    ethers.parseEther("1.0"),
                    ethers.parseEther("0.1"),
                    0,
                    90
                )
            ).to.be.revertedWith("Discount rate must be greater than zero");
        });

        it("should revert if duration is zero", async function () {
            const { ethers } = await deployAuction();
            const DutchAuction = await ethers.getContractFactory("DutchAuction");
            await expect(
                DutchAuction.deploy(
                    ethers.parseEther("1.0"),
                    ethers.parseEther("0.1"),
                    ethers.parseEther("0.01"),
                    0
                )
            ).to.be.revertedWith("Duration must be greater than zero");
        });
    });

    // =========================================================================
    // 2. PRICE CALCULATION
    // =========================================================================
    describe("Price calculation", function () {

        it("should return close to starting price right after deployment", async function () {
            const { auction, ethers } = await deployAuction();
            const price = await auction.getPrice();
            expect(price).to.be.closeTo(
                ethers.parseEther("1.0"),
                ethers.parseEther("0.05")
            );
        });

        it("should decrease price after time passes", async function () {
            const { auction, ethers } = await deployAuction();
            const priceBefore = await auction.getPrice();
            await fastForward(ethers, 20);
            const priceAfter = await auction.getPrice();
            expect(priceAfter).to.be.lessThan(priceBefore);
        });

        it("should decrease by correct amount after 20 seconds", async function () {
            const { auction, ethers } = await deployAuction();
            await fastForward(ethers, 20);
            const price = await auction.getPrice();
            expect(price).to.be.closeTo(
                ethers.parseEther("0.8"),
                ethers.parseEther("0.05")
            );
        });

        it("should never go below floor price", async function () {
            const { auction, ethers } = await deployAuction();
            await fastForward(ethers, 200);
            const price = await auction.getPrice();
            expect(price).to.equal(ethers.parseEther("0.1"));
        });

        it("should return zero after item is sold", async function () {
            const { auction, buyer1, ethers } = await deployAuction();
            const price = await auction.getPrice();
            await auction.connect(buyer1).buy({ value: price });
            expect(await auction.getPrice()).to.equal(0);
        });

        it("should return zero after auction expires", async function () {
            const { auction, seller, ethers } = await deployAuction();
            await fastForward(ethers, 91);
            await auction.connect(seller).expire();
            expect(await auction.getPrice()).to.equal(0);
        });
    });

    // =========================================================================
    // 3. BUYING
    // =========================================================================
    describe("Buying", function () {

        it("should accept purchase at current price", async function () {
            const { auction, buyer1, ethers } = await deployAuction();
            const price = await auction.getPrice();
            await auction.connect(buyer1).buy({ value: price });
            expect(await auction.sold()).to.equal(true);
        });

        it("should accept purchase with excess ETH and refund difference", async function () {
            const { auction, buyer1, ethers } = await deployAuction();
            const price = await auction.getPrice();
            const balanceBefore = await ethers.provider.getBalance(buyer1.address);
            const tx = await auction.connect(buyer1).buy({ value: ethers.parseEther("2.0") });
            const receipt = await tx.wait();
            const gasUsed = receipt.gasUsed * receipt.gasPrice;
            const balanceAfter = await ethers.provider.getBalance(buyer1.address);
            expect(balanceAfter).to.be.closeTo(
                balanceBefore - price - gasUsed,
                ethers.parseEther("0.01")
            );
        });

        it("should transfer sale proceeds to seller", async function () {
            const { auction, seller, buyer1, ethers } = await deployAuction();
            const price = await auction.getPrice();
            const sellerBalanceBefore = await ethers.provider.getBalance(seller.address);
            await auction.connect(buyer1).buy({ value: price });
            const sellerBalanceAfter = await ethers.provider.getBalance(seller.address);
            expect(sellerBalanceAfter).to.be.closeTo(
                sellerBalanceBefore + price,
                ethers.parseEther("0.01")
            );
        });

        it("should leave zero ETH in contract after sale", async function () {
            const { auction, buyer1, ethers } = await deployAuction();
            const price = await auction.getPrice();
            await auction.connect(buyer1).buy({ value: price });
            expect(await auction.getContractBalance()).to.equal(0);
        });

        it("should revert if payment is insufficient", async function () {
            const { auction, buyer1, ethers } = await deployAuction();
            await expect(
                auction.connect(buyer1).buy({ value: ethers.parseEther("0.05") })
            ).to.be.revertedWith("Not enough ETH sent - check getPrice() first");
        });

        it("should revert if already sold", async function () {
            const { auction, buyer1, buyer2, ethers } = await deployAuction();
            const price = await auction.getPrice();
            await auction.connect(buyer1).buy({ value: price });
            await expect(
                auction.connect(buyer2).buy({ value: ethers.parseEther("1.0") })
            ).to.be.revertedWith("Item has already been sold");
        });

        it("should revert if auction has expired", async function () {
            const { auction, seller, buyer1, ethers } = await deployAuction();
            await fastForward(ethers, 91);
            await auction.connect(seller).expire();
            await expect(
                auction.connect(buyer1).buy({ value: ethers.parseEther("1.0") })
            ).to.be.revertedWith("Auction has expired");
        });

        it("should revert if auction time has run out", async function () {
            const { auction, buyer1, ethers } = await deployAuction();
            await fastForward(ethers, 91);
            await expect(
                auction.connect(buyer1).buy({ value: ethers.parseEther("0.1") })
            ).to.be.revertedWith("Auction time has run out");
        });
    });

    // =========================================================================
    // 4. EXPIRE
    // =========================================================================
    describe("Expire", function () {

        it("should allow seller to expire after time runs out", async function () {
            const { auction, seller, ethers } = await deployAuction();
            await fastForward(ethers, 91);
            await auction.connect(seller).expire();
            expect(await auction.expired()).to.equal(true);
        });

        it("should revert if non-seller tries to expire", async function () {
            const { auction, buyer1, ethers } = await deployAuction();
            await fastForward(ethers, 91);
            await expect(
                auction.connect(buyer1).expire()
            ).to.be.revertedWith("Only the seller can expire the auction");
        });

        it("should revert if expire called before time runs out", async function () {
            const { auction, seller } = await deployAuction();
            await expect(
                auction.connect(seller).expire()
            ).to.be.revertedWith("Auction has not expired yet");
        });

        it("should revert if expire called after already sold", async function () {
            const { auction, seller, buyer1, ethers } = await deployAuction();
            const price = await auction.getPrice();
            await auction.connect(buyer1).buy({ value: price });
            await fastForward(ethers, 91);
            await expect(
                auction.connect(seller).expire()
            ).to.be.revertedWith("Item was already sold");
        });
    });

    // =========================================================================
    // 5. HELPER FUNCTIONS
    // =========================================================================
    describe("Helper functions", function () {

        it("should return positive time left at start", async function () {
            const { auction } = await deployAuction();
            expect(await auction.getTimeLeft()).to.be.greaterThan(0);
        });

        it("should return zero time left after expiry time", async function () {
            const { auction, ethers } = await deployAuction();
            await fastForward(ethers, 91);
            expect(await auction.getTimeLeft()).to.equal(0);
        });

        it("should return correct auction info", async function () {
            const { auction, ethers } = await deployAuction();
            const [currentPrice, timeLeft, isSold, isExpired, startPrice, floorPriceVal] =
                await auction.getAuctionInfo();
            expect(isSold).to.equal(false);
            expect(isExpired).to.equal(false);
            expect(startPrice).to.equal(ethers.parseEther("1.0"));
            expect(floorPriceVal).to.equal(ethers.parseEther("0.1"));
            expect(timeLeft).to.be.greaterThan(0);
            expect(currentPrice).to.be.greaterThan(0);
        });

        it("should return zero contract balance after sale", async function () {
            const { auction, buyer1, ethers } = await deployAuction();
            const price = await auction.getPrice();
            await auction.connect(buyer1).buy({ value: price });
            expect(await auction.getContractBalance()).to.equal(0);
        });

        it("should revert direct ETH transfer", async function () {
            const { auction, buyer1, ethers } = await deployAuction();
            await expect(
                buyer1.sendTransaction({
                    to: await auction.getAddress(),
                    value: ethers.parseEther("0.5")
                })
            ).to.be.revert(ethers);
        });
    });
});
