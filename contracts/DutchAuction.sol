// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// =============================================================================
// CONTRACT: DutchAuction
// =============================================================================
// A Dutch Auction works in the opposite direction to an English Auction.
// - Starts at a HIGH price
// - Price drops automatically over time according to a fixed rate
// - The FIRST person willing to pay the current price wins immediately
// - No bidding war — one transaction ends the whole auction
//
// Real-world uses: flower markets in the Netherlands (hence the name),
// DeFi loan liquidations (MakerDAO, Aave), token sales (Gnosis auction).
//
// The elegant part: the current price doesn't need to be stored anywhere.
// It's calculated on-the-fly from how much time has passed.
// =============================================================================

contract DutchAuction {

    // =========================================================================
    // STATE VARIABLES
    // Notice we use 'immutable' for most of these.
    // 'immutable' means: set once in the constructor, never changes after that.
    // Immutable variables are stored in bytecode, not storage — this makes
    // reading them much cheaper in gas than regular state variables.
    // =========================================================================

    address payable public immutable seller;
    // 'payable' on an address means we can send ETH to it.
    // We need this to transfer sale proceeds to the seller at the end.
    // 'immutable' because the seller never changes after deployment.

    uint256 public immutable startingPrice;
    // The highest price — what the auction starts at.
    // Must be set higher than floorPrice, obviously.
    // Stored in wei.

    uint256 public immutable floorPrice;
    // The lowest the price will ever go.
    // If nobody buys before price hits the floor, it stays at floor
    // until someone buys or the seller expires the auction.
    // Stored in wei.

    uint256 public immutable discountRate;
    // How many wei the price drops every second.
    // Example: if discountRate = 1000000000000000 (0.001 ETH),
    // the price drops by 0.001 ETH every second.
    // Choose this carefully — too high and it hits the floor in seconds.

    uint256 public immutable startTime;
    // The Unix timestamp when the auction started (set in constructor).
    // Used to calculate how much time has passed.

    uint256 public immutable expiryTime;
    // When the auction expires — seller can reclaim asset after this.

    bool public sold;
    // True once someone has bought. NOT immutable — it changes when bought.
    // This prevents anyone from buying twice.

    bool public expired;
    // True if the seller called expire() after the auction ran out of time.

    // =========================================================================
    // EVENTS
    // =========================================================================

    event AuctionStarted(
        uint256 startingPrice,
        uint256 floorPrice,
        uint256 discountRate,
        uint256 expiryTime
    );

    event ItemSold(address indexed buyer, uint256 price);
    // 'indexed' lets frontends filter events by buyer address efficiently.

    event AuctionExpired(uint256 finalPrice);
    // Emitted if the auction expires without a sale.

    // =========================================================================
    // CONSTRUCTOR
    // For testing in Remix, try these values:
    //   _startingPrice:  1000000000000000000  (1 ETH in wei)
    //   _floorPrice:     100000000000000000   (0.1 ETH in wei)
    //   _discountRate:   1000000000000000     (0.001 ETH per second)
    //   _durationSeconds: 300                 (5 minutes)
    //
    // With these settings:
    //   At t=0:   price = 1 ETH
    //   At t=100s: price = 0.9 ETH
    //   At t=900s: price = 0.1 ETH (floor — stops dropping here)
    // =========================================================================

    constructor(
        uint256 _startingPrice,
        uint256 _floorPrice,
        uint256 _discountRate,
        uint256 _durationSeconds
    ) {
        require(_startingPrice > _floorPrice, "Starting price must be above floor price");
        require(_discountRate > 0, "Discount rate must be greater than zero");
        require(_durationSeconds > 0, "Duration must be greater than zero");

        // Sanity check: make sure the price can actually reach the floor
        // before the auction expires. Otherwise discountRate is useless.
        // Total drop = discountRate * duration
        // We just warn implicitly — it'll just stay at floor if not enough.

        seller = payable(msg.sender);
        // msg.sender is whoever deployed the contract.
        // We cast it to payable because we'll need to send ETH to them.

        startingPrice = _startingPrice;
        floorPrice = _floorPrice;
        discountRate = _discountRate;
        startTime = block.timestamp;
        expiryTime = block.timestamp + _durationSeconds;

        emit AuctionStarted(_startingPrice, _floorPrice, _discountRate, expiryTime);
    }

    // =========================================================================
    // FUNCTIONS
    // =========================================================================

    // -------------------------------------------------------------------------
    // getPrice()
    // THE key function of a Dutch auction.
    // Returns the current price at this exact moment in time.
    //
    // 'view' means this function only reads state — it never writes anything.
    // Reading is free when called from outside the blockchain (off-chain).
    // Only costs gas if called from another contract (on-chain call).
    //
    // This is called "on-the-fly calculation" — we don't store the price,
    // we calculate it fresh every time someone asks.
    // -------------------------------------------------------------------------
    function getPrice() public view returns (uint256) {

        if (sold || expired) {
            return 0;
            // Auction is over — price is meaningless, return 0.
        }

        uint256 timeElapsed = block.timestamp - startTime;
        // How many seconds have passed since the auction started.
        // block.timestamp is the current block's Unix timestamp.
        // startTime was stored when the contract was deployed.

        uint256 totalDiscount = discountRate * timeElapsed;
        // Total price reduction so far.
        // Example: discountRate=0.001 ETH, timeElapsed=100 seconds
        //          totalDiscount = 0.001 * 100 = 0.1 ETH

        if (totalDiscount >= startingPrice - floorPrice) {
            // The price has dropped as far as it can go — return the floor.
            // Without this check, the subtraction below could underflow
            // (go negative) — but Solidity 0.8.x would revert on underflow anyway.
            // This check gives us a clean floor instead of a revert.
            return floorPrice;
        }

        return startingPrice - totalDiscount;
        // Current price = starting price minus all the discounts accumulated so far.
    }

    // -------------------------------------------------------------------------
    // buy()
    // The function that ends the auction.
    // Send ETH >= getPrice() and you win immediately.
    // If you send too much, the excess is refunded automatically.
    // -------------------------------------------------------------------------
    function buy() external payable {

        require(!sold, "Item has already been sold");
        require(!expired, "Auction has expired");
        require(block.timestamp < expiryTime, "Auction time has run out");

        uint256 price = getPrice();
        // Calculate the current price at this exact moment.
        // Important: we call this ONCE and store it in a local variable.
        // If we called getPrice() multiple times in the same function,
        // and block.timestamp somehow changed between calls (it can't in
        // the same transaction, but it's good practice to be explicit),
        // we could get inconsistent prices.

        require(msg.value >= price, "Not enough ETH sent - check getPrice() first");
        // msg.value is the ETH the buyer sent with this transaction.
        // If they sent less than the current price, reject the transaction.
        // The buyer's ETH is automatically refunded on revert.

        sold = true;
        // Mark as sold FIRST — before any ETH transfers.
        // This is the same pattern as English auction's withdraw():
        // update state → then interact with external addresses.
        // Prevents reentrancy even though this contract doesn't loop.

        uint256 refund = msg.value - price;
        // Calculate how much to send back.
        // If they sent exactly the right amount, refund = 0.
        // If they sent too much, refund = the extra.

        if (refund > 0) {
            (bool refundSuccess, ) = payable(msg.sender).call{value: refund}("");
            require(refundSuccess, "Refund to buyer failed");
            // Send back any overpayment immediately.
        }

        (bool sellerSuccess, ) = seller.call{value: price}("");
        require(sellerSuccess, "Payment to seller failed");
        // Transfer the sale price to the seller.
        // seller is already payable (declared in state variables).

        emit ItemSold(msg.sender, price);
        // Log the sale. The buyer's address and the final price are recorded forever.

        // NOTE: In a full implementation, you would transfer the NFT or asset
        // to msg.sender here. For Remix testing we're just handling ETH.
    }

    // -------------------------------------------------------------------------
    // expire()
    // If nobody buys before expiryTime, the seller can call this to officially
    // close the auction and reclaim their asset.
    // -------------------------------------------------------------------------
    function expire() external {
        require(msg.sender == seller, "Only the seller can expire the auction");
        require(!sold, "Item was already sold");
        require(!expired, "Already expired");
        require(block.timestamp >= expiryTime, "Auction has not expired yet");

        expired = true;

        emit AuctionExpired(getPrice());
        // Log what the final price was when it expired.
        // (Useful for the seller to analyze: was the floor too high?)
    }

    // -------------------------------------------------------------------------
    // getTimeLeft()
    // Helper function — how many seconds until the auction expires.
    // -------------------------------------------------------------------------
    function getTimeLeft() external view returns (uint256) {
        if (block.timestamp >= expiryTime) {
            return 0;
        }
        return expiryTime - block.timestamp;
    }

    // -------------------------------------------------------------------------
    // getAuctionInfo()
    // Returns a summary of the auction's current state in one call.
    // Useful in Remix — click one button, see everything at once.
    // Returning multiple values uses a tuple: (type1, type2, type3, ...).
    // -------------------------------------------------------------------------
    function getAuctionInfo() external view returns (
        uint256 currentPrice,
        uint256 timeLeft,
        bool isSold,
        bool isExpired,
        uint256 startPrice,
        uint256 floorPriceVal
    ) {
        currentPrice = getPrice();
        timeLeft = block.timestamp >= expiryTime ? 0 : expiryTime - block.timestamp;
        isSold = sold;
        isExpired = expired;
        startPrice = startingPrice;
        floorPriceVal = floorPrice;
        // Solidity can return named variables — they're automatically returned
        // at the end of the function without needing an explicit return statement.
    }

    // -------------------------------------------------------------------------
    // getContractBalance()
    // How much ETH the contract holds right now.
    // After a successful sale, this should be 0 (all sent to seller and buyer).
    // -------------------------------------------------------------------------
    function getContractBalance() external view returns (uint256) {
        return address(this).balance;
    }

    // -------------------------------------------------------------------------
    // receive()
    // Rejects any ETH sent directly to the contract address.
    // All ETH must come through buy().
    // -------------------------------------------------------------------------
    receive() external payable {
        revert("Use the buy() function to purchase");
    }
}
