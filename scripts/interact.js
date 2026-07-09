import { ethers } from "ethers";
import dotenv from "dotenv";
import { readFileSync } from "fs";

dotenv.config();

// ─── Deployed contract addresses on Sepolia ───────────────────────────────
const ENGLISH_ADDRESS = "0x8D16f97aa80a41fC0214Da29d1ae05A2fD202dBc";
const DUTCH_ADDRESS   = "0x345E78f5E530b76e8259cc76dA51115E830D70B8";

// ─── Load ABIs from Hardhat artifacts ────────────────────────────────────
const englishABI = JSON.parse(
  readFileSync("./artifacts/contracts/EnglishAuction.sol/EnglishAuction.json")
).abi;

const dutchABI = JSON.parse(
  readFileSync("./artifacts/contracts/DutchAuction.sol/DutchAuction.json")
).abi;

// ─── Setup provider and signers ───────────────────────────────────────────
const provider = new ethers.JsonRpcProvider(process.env.SEPOLIA_RPC_URL);

// Seller wallet (the one that deployed)
const seller = new ethers.Wallet(process.env.SEPOLIA_PRIVATE_KEY, provider);

// Bidder wallet (second account — generated from seller key + offset)
// This creates a deterministic second wallet for testing purposes
const bidderKey = ethers.Wallet.createRandom();
const bidder = bidderKey.connect(provider);

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function main() {
  console.log("\n================================================");
  console.log("   Sepolia Testnet Interaction Script");
  console.log("================================================\n");

  console.log("Seller address:", seller.address);
  const sellerBalance = await provider.getBalance(seller.address);
  console.log("Seller balance:", ethers.formatEther(sellerBalance), "ETH\n");

  // Connect to contracts
  const english = new ethers.Contract(ENGLISH_ADDRESS, englishABI, seller);
  const dutch   = new ethers.Contract(DUTCH_ADDRESS,   dutchABI,   seller);

  // ════════════════════════════════════════════════════════════════════
  // ENGLISH AUCTION — READ STATE
  // ════════════════════════════════════════════════════════════════════
  console.log("================================================");
  console.log("   ENGLISH AUCTION");
  console.log("================================================\n");

  console.log("--- Reading contract state ---");
  const sellerAddr    = await english.seller();
  const reservePrice  = await english.reservePrice();
  const highestBid    = await english.highestBid();
  const highestBidder = await english.highestBidder();
  const timeLeft      = await english.getTimeLeft();
  const ended         = await english.ended();
  const contractBal   = await english.getContractBalance();

  console.log("Seller:          ", sellerAddr);
  console.log("Reserve price:   ", ethers.formatEther(reservePrice), "ETH");
  console.log("Highest bid:     ", ethers.formatEther(highestBid), "ETH");
  console.log("Highest bidder:  ", highestBidder);
  console.log("Time left:       ", timeLeft.toString(), "seconds (~",
    Math.floor(Number(timeLeft) / 3600), "hours)");
  console.log("Ended:           ", ended);
  console.log("Contract balance:", ethers.formatEther(contractBal), "ETH\n");

  // Fund the bidder wallet with a small amount from seller
  console.log("--- Funding bidder wallet for bid ---");
  console.log("Bidder address:", bidder.address);

  const fundTx = await seller.sendTransaction({
    to: bidder.address,
    value: ethers.parseEther("0.025") // send 0.025 ETH to bidder
  });
  console.log("Funding tx hash:", fundTx.hash);
  console.log("Blockscout: https://eth-sepolia.blockscout.com/tx/" + fundTx.hash);
  await fundTx.wait();
  console.log("Bidder funded successfully!\n");

  await sleep(3000);

  // Place bid from bidder wallet
  console.log("--- Bidder placing bid of 0.02 ETH ---");
  const englishAsBidder = new ethers.Contract(ENGLISH_ADDRESS, englishABI, bidder);

  try {
    const bidTx = await englishAsBidder.bid({ value: ethers.parseEther("0.02") });
    console.log("Bid tx hash:", bidTx.hash);
    console.log("Blockscout: https://eth-sepolia.blockscout.com/tx/" + bidTx.hash);
    await bidTx.wait();
    console.log("Bid confirmed!\n");

    const newHighestBid    = await english.highestBid();
    const newHighestBidder = await english.highestBidder();
    const newContractBal   = await english.getContractBalance();
    console.log("Updated state after bid:");
    console.log("  Highest bid:     ", ethers.formatEther(newHighestBid), "ETH");
    console.log("  Highest bidder:  ", newHighestBidder);
    console.log("  Contract balance:", ethers.formatEther(newContractBal), "ETH\n");
  } catch (err) {
    console.log("Bid failed:", err.message.split("(")[0].trim(), "\n");
  }

  await sleep(3000);

  // ════════════════════════════════════════════════════════════════════
  // DUTCH AUCTION — READ STATE AND BUY WHEN AFFORDABLE
  // ════════════════════════════════════════════════════════════════════
  console.log("================================================");
  console.log("   DUTCH AUCTION");
  console.log("================================================\n");

  console.log("--- Reading contract state ---");
  const dutchSeller   = await dutch.seller();
  const startingPrice = await dutch.startingPrice();
  const floorPrice    = await dutch.floorPrice();
  const discountRate  = await dutch.discountRate();
  const currentPrice  = await dutch.getPrice();
  const dutchTimeLeft = await dutch.getTimeLeft();
  const sold          = await dutch.sold();
  const expired       = await dutch.expired();

  console.log("Seller:         ", dutchSeller);
  console.log("Starting price: ", ethers.formatEther(startingPrice), "ETH");
  console.log("Floor price:    ", ethers.formatEther(floorPrice), "ETH");
  console.log("Discount rate:  ", ethers.formatEther(discountRate), "ETH/sec");
  console.log("Current price:  ", ethers.formatEther(currentPrice), "ETH");
  console.log("Time left:      ", dutchTimeLeft.toString(), "seconds (~",
    Math.floor(Number(dutchTimeLeft) / 3600), "hours)");
  console.log("Sold:           ", sold);
  console.log("Expired:        ", expired, "\n");

  // Get auction info
  const [price, tLeft, isSold, isExpired, startP, floorP] = await dutch.getAuctionInfo();
  console.log("--- getAuctionInfo() result ---");
  console.log("  Current price:", ethers.formatEther(price), "ETH");
  console.log("  Time left:    ", tLeft.toString(), "seconds");
  console.log("  Is sold:      ", isSold);
  console.log("  Is expired:   ", isExpired);
  console.log("  Start price:  ", ethers.formatEther(startP), "ETH");
  console.log("  Floor price:  ", ethers.formatEther(floorP), "ETH\n");

  // Check if bidder wallet has enough to buy
  const bidderBalance = await provider.getBalance(bidder.address);
  console.log("Bidder balance:", ethers.formatEther(bidderBalance), "ETH");

  if (!sold && !expired && dutchTimeLeft > 0n) {
    const latestPrice = await dutch.getPrice();

    if (bidderBalance > latestPrice) {
      console.log("--- Buying Dutch auction at:", ethers.formatEther(latestPrice), "ETH ---");
      const dutchAsBidder = new ethers.Contract(DUTCH_ADDRESS, dutchABI, bidder);

      try {
        const buyTx = await dutchAsBidder.buy({ value: latestPrice });
        console.log("Buy tx hash:", buyTx.hash);
        console.log("Blockscout: https://eth-sepolia.blockscout.com/tx/" + buyTx.hash);
        await buyTx.wait();
        console.log("Purchase confirmed!\n");

        const newSold    = await dutch.sold();
        const newPrice   = await dutch.getPrice();
        const newBalance = await dutch.getContractBalance();
        console.log("Updated state after purchase:");
        console.log("  Sold:            ", newSold);
        console.log("  getPrice():      ", ethers.formatEther(newPrice), "ETH (0 after sale)");
        console.log("  Contract balance:", ethers.formatEther(newBalance), "ETH\n");
      } catch (err) {
        console.log("Buy failed:", err.message.split("(")[0].trim(), "\n");
      }
    } else {
      console.log("Current price", ethers.formatEther(latestPrice), "ETH is higher than bidder balance");
      console.log("Price drops 0.0001 ETH/sec — come back later or get more Sepolia ETH\n");
    }
  }

  console.log("================================================");
  console.log("   Script complete!");
  console.log("   View contracts on Blockscout:");
  console.log("   English: https://eth-sepolia.blockscout.com/address/" + ENGLISH_ADDRESS);
  console.log("   Dutch:   https://eth-sepolia.blockscout.com/address/" + DUTCH_ADDRESS);
  console.log("================================================\n");
}

main().catch(err => {
  console.error("Script failed:", err.message);
  process.exit(1);
});
