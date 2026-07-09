import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const AuctionModule = buildModule("AuctionModule", (m) => {

  const englishAuction = m.contract("EnglishAuction", [
    10000000000000000n,   // 0.01 ETH reserve price
    86400n                // 24 hours duration
  ]);

  const dutchAuction = m.contract("DutchAuction", [
    100000000000000000n,  // 0.1 ETH starting price
    10000000000000000n,   // 0.01 ETH floor price
    100000000000000n,     // 0.0001 ETH per second discount
    86400n                // 24 hours duration
  ]);

  return { englishAuction, dutchAuction };
});

export default AuctionModule;