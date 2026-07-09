# Solidity Auction Contracts

Two auction mechanisms implemented as Solidity smart contracts, tested with
Hardhat 3 (`mocha` + `ethers.js`) and deployed to the Sepolia testnet.

## Contracts

### `EnglishAuction.sol`
The classic ascending-price auction: bidders compete by placing
increasingly higher bids until time runs out; the highest bidder wins.
Outbid participants can withdraw their funds at any time (pull-payment
pattern, avoids reentrancy and failed-transfer griefing).

### `DutchAuction.sol`
The reverse: the price starts high and drops automatically over time at a
fixed rate down to a floor price. The first buyer willing to pay the
current price wins immediately — no bidding war, one transaction ends the
auction. The current price is computed on-the-fly from elapsed time rather
than stored, which keeps the contract simple and gas-efficient.

Both contracts follow the checks-effects-interactions pattern to guard
against reentrancy, use `immutable` state variables where possible to
reduce gas costs, and emit events for all state-changing actions.

## Live deployment (Sepolia testnet)

| Contract | Address |
|---|---|
| EnglishAuction | [`0x8D16f97aa80a41fC0214Da29d1ae05A2fD202dBc`](https://sepolia.etherscan.io/address/0x8D16f97aa80a41fC0214Da29d1ae05A2fD202dBc) |
| DutchAuction | [`0x345E78f5E530b76e8259cc76dA51115E830D70B8`](https://sepolia.etherscan.io/address/0x345E78f5E530b76e8259cc76dA51115E830D70B8) |

## Project structure

```
contracts/           Solidity source (EnglishAuction.sol, DutchAuction.sol)
test/                 Mocha/ethers.js tests (unit + system/integration tests)
ignition/modules/     Hardhat Ignition deployment module
scripts/interact.js   Standalone script to interact with the live Sepolia deployment
hardhat.config.ts     Network, compiler, and plugin configuration
```

## Setup

```bash
npm install
cp .env.example .env
# fill in SEPOLIA_RPC_URL, SEPOLIA_PRIVATE_KEY, ETHERSCAN_API_KEY in .env
```

## Testing

```bash
npx hardhat test          # run all tests
npx hardhat test solidity # Solidity-native tests only
npx hardhat test mocha    # TypeScript/JS integration tests only
```

Each contract has both a unit test suite and a system/integration test
suite (`*.test.js` / `*.system.test.js`) covering deployment, the core
auction lifecycle, edge cases (e.g. late bids, double withdrawal,
non-seller trying to end the auction), and event emission.

## Deployment

Deploy to a local simulated chain:
```bash
npx hardhat ignition deploy ignition/modules/Deploy.js
```

Deploy to Sepolia:
```bash
npx hardhat ignition deploy --network sepolia ignition/modules/Deploy.js
```

## Interacting with the live contracts

`scripts/interact.js` connects to the deployed Sepolia contracts and walks
through a sample bidding/buying flow using `ethers.js`:
```bash
node scripts/interact.js
```
