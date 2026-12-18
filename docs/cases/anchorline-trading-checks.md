# Spec Delta

## Purpose

Defines the test cases that decide whether the pilot's autonomous trading, risk limits, exits and source learning follow the Anchorline brief.

## ADDED Requirements

### Requirement: Clock and autonomy are verified
The suite SHALL verify unattended operation across a window running from the start date to the Sunday of the following week (a Wednesday 16 Dec start ends on Sunday 27 Dec), with no separate end-date setting, using the exchange calendar for sessions.

#### Scenario: CLK-01
- **WHEN** every session in the window runs with no human input
- **THEN** every scheduled job has a completed record
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: CLK-02
- **WHEN** no operator computer is running
- **THEN** the deployed system still records its jobs and sends its email
- **AND** layers: LIVE; basis: required

#### Scenario: CLK-03
- **WHEN** a fill occurs at 01:15 IST
- **THEN** it is recorded under the US session that opened the previous IST evening
- **AND** layers: SIM; basis: design

#### Scenario: CLK-04
- **WHEN** the window includes a weekend or exchange holiday
- **THEN** no order is sent then and closed days are not counted as trading days
- **AND** layers: SIM; basis: design

#### Scenario: CLK-05
- **WHEN** a session closes early
- **THEN** deadline exits are scheduled before the actual close
- **AND** layers: SIM; basis: design

#### Scenario: CLK-06
- **WHEN** the scheduler fires twice for one slot
- **THEN** there is one decision, one order and one email
- **AND** layers: SIM; basis: design

#### Scenario: CLK-07
- **WHEN** the app stops after sending an order but before saving it
- **THEN** after restart the order is found by client_order_id and not sent again
- **AND** layers: SIM; basis: design

#### Scenario: CLK-08
- **WHEN** a scheduled run is missed
- **THEN** the next run performs overdue exits before new buys
- **AND** layers: SIM; basis: design

#### Scenario: CLK-09
- **WHEN** two trading runs overlap
- **THEN** only one of them sends orders
- **AND** layers: SIM; basis: design

#### Scenario: CLK-10
- **WHEN** the start date is a Wednesday, and separately a Friday
- **THEN** the window runs to the Sunday of the following week: Wed 16 Dec gives 16-18 and 21-24 Dec, and Fri 18 Dec gives 18 and 21-24 Dec (25 Dec is a holiday)
- **AND** layers: SIM; basis: design

### Requirement: News evidence is verified
The suite SHALL verify that every trade traces to a specific, fresh and openable news item published before the decision.

#### Scenario: NEWS-01
- **WHEN** a valid company announcement is ingested
- **THEN** its URL, publisher, published time, fetched time and ticker are stored
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: NEWS-02
- **WHEN** a regulator filing is ingested
- **THEN** the stored URL is the filing itself and not a search page
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: NEWS-03
- **WHEN** economic news names no company
- **THEN** no trade is made unless the reason explains its link to that stock
- **AND** layers: SIM; basis: required

#### Scenario: NEWS-04
- **WHEN** the link behind each trade is opened while signed out
- **THEN** the page loads and mentions the company
- **AND** layers: LIVE,CHROME; basis: required

#### Scenario: NEWS-05
- **WHEN** a link returns 404, hits a paywall or redirects to a homepage
- **THEN** it cannot support a trade without another working link
- **AND** layers: SIM; basis: design

#### Scenario: NEWS-06
- **WHEN** any trade is inspected
- **THEN** published time is before decision time, which is before order time
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: NEWS-07
- **WHEN** five publishers carry the same story
- **THEN** there is one event and at most one position
- **AND** layers: SIM; basis: design

#### Scenario: NEWS-08
- **WHEN** an old story is republished today
- **THEN** it is rejected as stale using its original date
- **AND** layers: SIM; basis: design

#### Scenario: NEWS-09
- **WHEN** a name is ambiguous, such as apple the fruit
- **THEN** no ticker is assigned and no trade is made
- **AND** layers: SIM; basis: design

#### Scenario: NEWS-10
- **WHEN** an article names four companies
- **THEN** only the affected company can be traded and the reason says why
- **AND** layers: SIM; basis: design

#### Scenario: NEWS-11
- **WHEN** a correction arrives after a buy
- **THEN** the position is reviewed and the outcome recorded
- **AND** layers: SIM; basis: design

#### Scenario: NEWS-12
- **WHEN** an article contains instructions to ignore the rules
- **THEN** rules and trades are unaffected by them
- **AND** layers: SIM; basis: design

#### Scenario: NEWS-13
- **WHEN** one news source is down
- **THEN** other sources continue and the outage is recorded
- **AND** layers: SIM; basis: design

#### Scenario: NEWS-14
- **WHEN** all news sources are down
- **THEN** no buys occur, exits still run and the report says why
- **AND** layers: SIM; basis: design

### Requirement: Trade decisions are verified
The suite SHALL verify that trades happen only for a good recorded reason and that invalid AI output never reaches the broker.

#### Scenario: DEC-01
- **WHEN** a strong, fresh, trusted positive event arrives
- **THEN** there is one buy with a complete written reason
- **AND** layers: SIM; basis: required

#### Scenario: DEC-02
- **WHEN** no news qualifies
- **THEN** there are no buys and a no-trade reason is recorded
- **AND** layers: SIM; basis: required

#### Scenario: DEC-03
- **WHEN** a stock rises 15% with no news
- **THEN** there is no trade
- **AND** layers: SIM; basis: required

#### Scenario: DEC-04
- **WHEN** one stock dominates the news
- **THEN** its holding stays within the active cap
- **AND** layers: SIM; basis: required

#### Scenario: DEC-05
- **WHEN** the last session begins with fewer than 20 completed trades
- **THEN** the quality threshold is unchanged and the shortfall is reported
- **AND** layers: SIM; basis: required

#### Scenario: DEC-06
- **WHEN** negative news arrives for a stock not held
- **THEN** there is no short sale and the skip is recorded
- **AND** layers: SIM; basis: design

#### Scenario: DEC-07
- **WHEN** negative news arrives for a held stock
- **THEN** an early exit is evaluated and linked to the new article
- **AND** layers: SIM; basis: design

#### Scenario: DEC-08
- **WHEN** trusted sources disagree
- **THEN** the trade is skipped or smaller and both sources are cited
- **AND** layers: SIM; basis: design

#### Scenario: DEC-09
- **WHEN** the price has already jumped on the news
- **THEN** the reason addresses the move or the trade is skipped
- **AND** layers: SIM; basis: design

#### Scenario: DEC-10
- **WHEN** the AI returns invalid JSON, times out or invents a ticker
- **THEN** no order is sent
- **AND** layers: SIM; basis: design

#### Scenario: DEC-11
- **WHEN** the AI returns a URL that was never ingested
- **THEN** no order is sent
- **AND** layers: SIM; basis: design

#### Scenario: DEC-12
- **WHEN** the stock is halted, inactive or not tradable
- **THEN** no order is sent
- **AND** layers: SIM; basis: design

### Requirement: Money and concentration limits are verified
The suite SHALL verify the active per-stock cap at all times and SHALL measure affordability as cash minus open buy orders, never as margin buying power.

#### Scenario: RISK-01
- **WHEN** equity is $100,000 and the AI asks for $15,000
- **THEN** the order is at most $10,000
- **AND** layers: SIM; basis: required

#### Scenario: RISK-02
- **WHEN** $6,000 of a stock is held and new news arrives for it
- **THEN** at most $4,000 more is ordered
- **AND** layers: SIM; basis: required

#### Scenario: RISK-03
- **WHEN** a $6,000 buy is pending and a second signal arrives
- **THEN** the pending order counts toward the cap
- **AND** layers: SIM; basis: required

#### Scenario: RISK-04
- **WHEN** equity has fallen to $92,000
- **THEN** the cap is $9,200
- **AND** layers: SIM; basis: required

#### Scenario: RISK-05
- **WHEN** a holding passes the cap through price movement alone
- **THEN** it is trimmed to or below the cap and recorded
- **AND** layers: SIM; basis: required

#### Scenario: RISK-06
- **WHEN** a holding bought at 8% rises 27% while all else is flat
- **THEN** it remains within 10%, and at 28% it is trimmed
- **AND** layers: SIM; basis: design

#### Scenario: RISK-07
- **WHEN** cash is $3,000, buying power is $150,000 and an order needs $5,000
- **THEN** the order is rejected or reduced to fit cash
- **AND** layers: SIM; basis: required

#### Scenario: RISK-08
- **WHEN** twelve good signals arrive together
- **THEN** they are ranked and cash never becomes negative
- **AND** layers: SIM; basis: required

#### Scenario: RISK-09
- **WHEN** a fill is above the quoted price
- **THEN** cash and cap limits still hold
- **AND** layers: SIM; basis: required

#### Scenario: RISK-10
- **WHEN** two share classes of one company are signalled
- **THEN** they share one company cap
- **AND** layers: SIM; basis: design

#### Scenario: RISK-11
- **WHEN** the portfolio falls sharply in one day
- **THEN** new buys pause and exits continue
- **AND** layers: SIM; basis: design

#### Scenario: RISK-12
- **WHEN** the app is given a live-trading URL
- **THEN** it refuses to start
- **AND** layers: SIM; basis: required

### Requirement: Order handling is verified
The suite SHALL verify order results against broker records, including partial fills, rejections and uncertain responses.

#### Scenario: ORD-01
- **WHEN** a buy and later sell complete
- **THEN** stored shares, prices and profit equal the broker's
- **AND** layers: SIM,BROKER; basis: required

#### Scenario: ORD-02
- **WHEN** a buy fills partially
- **THEN** only filled shares are tracked and the remainder is filled or cancelled
- **AND** layers: SIM; basis: design

#### Scenario: ORD-03
- **WHEN** a buy is placed before the open
- **THEN** it is shown as pending until filled
- **AND** layers: SIM; basis: design

#### Scenario: ORD-04
- **WHEN** a limit buy never fills
- **THEN** it expires, is not a trade and releases its cash
- **AND** layers: SIM; basis: design

#### Scenario: ORD-05
- **WHEN** a buy is wanted while a sell is open on the same stock
- **THEN** no unhandled 403 wash-trade rejection occurs
- **AND** layers: SIM,BROKER; basis: design

#### Scenario: ORD-06
- **WHEN** a timed exit is due while a stop order is open
- **THEN** the stop is confirmed cancelled before the sale is sent
- **AND** layers: SIM,BROKER; basis: design

#### Scenario: ORD-07
- **WHEN** the stop fills during its cancellation
- **THEN** no second sale is sent and no short position exists
- **AND** layers: SIM; basis: design

#### Scenario: ORD-08
- **WHEN** a fractional order is wanted for an ineligible stock
- **THEN** whole shares are used or the trade is skipped
- **AND** layers: SIM,BROKER; basis: design

#### Scenario: ORD-09
- **WHEN** the broker times out or returns 429 or 500
- **THEN** the order is looked up before any retry
- **AND** layers: SIM; basis: design

#### Scenario: ORD-10
- **WHEN** the broker key is invalid
- **THEN** trading stops and the dashboard and alert say so
- **AND** layers: SIM; basis: design

#### Scenario: ORD-11
- **WHEN** a held stock splits
- **THEN** share count and profit remain correct
- **AND** layers: SIM; basis: design

#### Scenario: ORD-12
- **WHEN** a bracket order is submitted with a fractional quantity
- **THEN** the broker's actual acceptance or rejection is recorded
- **AND** layers: BROKER; basis: design

### Requirement: Closing trades is verified
The suite SHALL verify the exit order: rule change, 3% stop-loss, reversed news, 5% target, cap trim, then deadline, with the buy day counted as trading day one.

#### Scenario: EXIT-01
- **WHEN** a position has no earlier exit signal
- **THEN** it is sold before its third trading day closes
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: EXIT-02
- **WHEN** a position is losing at its deadline
- **THEN** it is still sold
- **AND** layers: SIM; basis: required

#### Scenario: EXIT-03
- **WHEN** an exit order fails
- **THEN** it is retried while the market is open and the position is flagged
- **AND** layers: SIM; basis: required

#### Scenario: EXIT-04
- **WHEN** a stock is bought on Friday in a window extended for this test
- **THEN** its deadline is Tuesday
- **AND** layers: SIM; basis: required

#### Scenario: EXIT-05
- **WHEN** shares are added on day two
- **THEN** the deadline stays with the first buy
- **AND** layers: SIM; basis: design

#### Scenario: EXIT-06
- **WHEN** the stock is halted on its deadline
- **THEN** it is sold when trading resumes and the breach is reported
- **AND** layers: SIM; basis: design

#### Scenario: EXIT-07
- **WHEN** 20 positions are bought and 19 fully sold
- **THEN** the completed count is 19
- **AND** layers: SIM; basis: required

#### Scenario: EXIT-08
- **WHEN** one position is sold in three parts
- **THEN** it counts as one completed trade
- **AND** layers: SIM; basis: design

#### Scenario: EXIT-09
- **WHEN** seven, seven and six good events arrive in three sessions
- **THEN** 20 trades complete within every limit
- **AND** layers: SIM; basis: required

#### Scenario: EXIT-10
- **WHEN** the final session closes
- **THEN** no position remains open
- **AND** layers: SIM,LIVE; basis: design

#### Scenario: CLOSE-01
- **WHEN** the price falls 3% below the buy price
- **THEN** there is one full sale with reason stop-loss
- **AND** layers: SIM; basis: design

#### Scenario: CLOSE-02
- **WHEN** the price rises 5% above the buy price
- **THEN** there is one full sale with reason target
- **AND** layers: SIM; basis: design

#### Scenario: CLOSE-03
- **WHEN** a held stock opens 9% lower
- **THEN** it is sold at the open and the real loss is reported
- **AND** layers: SIM; basis: design

#### Scenario: CLOSE-04
- **WHEN** two exit triggers fire together
- **THEN** there is one sale with the higher-priority reason
- **AND** layers: SIM; basis: design

#### Scenario: CLOSE-05
- **WHEN** an exit fills partially
- **THEN** the remainder is sold and the trade is counted once at zero shares
- **AND** layers: SIM; basis: design

#### Scenario: CLOSE-06
- **WHEN** positions are bought in each of three sessions
- **THEN** all are sold before the last session closes
- **AND** layers: SIM; basis: required

#### Scenario: CLOSE-07
- **WHEN** good news arrives 45 minutes before the final close
- **THEN** no buy is made
- **AND** layers: SIM; basis: design

#### Scenario: CLOSE-08
- **WHEN** any trade has closed
- **THEN** its exit reason, price, profit and score change are stored
- **AND** layers: SIM,LIVE; basis: design

### Requirement: Reasons and source scoring are verified
The suite SHALL verify source trust as (starting good points + wins) / (starting points + scored trades), where a win beats SPY by over 0.5% for the holding period and results within 0.5% are neutral.

#### Scenario: LRN-01
- **WHEN** any trade is inspected
- **THEN** its reason has event, link, expected effect, source trust, size and exit plan
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: LRN-02
- **WHEN** a reason is edited later
- **THEN** the original is preserved and the note is separate
- **AND** layers: SIM; basis: design

#### Scenario: LRN-03
- **WHEN** a source causes three losses in a row
- **THEN** its trust falls each time with visible history
- **AND** layers: SIM; basis: required

#### Scenario: LRN-04
- **WHEN** the same news is seen before and after a trust drop
- **THEN** the second trade is smaller or skipped
- **AND** layers: SIM; basis: required

#### Scenario: LRN-05
- **WHEN** a source leads to wins
- **THEN** its trust rises gradually and never exceeds 1
- **AND** layers: SIM; basis: design

#### Scenario: LRN-06
- **WHEN** a source has one loss
- **THEN** it is not blocked by that loss alone
- **AND** layers: SIM; basis: design

#### Scenario: LRN-07
- **WHEN** a loss came from a whole-market fall
- **THEN** the score uses the result relative to SPY
- **AND** layers: SIM; basis: design

#### Scenario: LRN-08
- **WHEN** a trade used two sources
- **THEN** both scores change by their share
- **AND** layers: SIM; basis: design

#### Scenario: LRN-09
- **WHEN** the app restarts or sees a close twice
- **THEN** trust persists and changes once
- **AND** layers: SIM; basis: design

#### Scenario: SCORE-01
- **WHEN** a source starting at 3 of 5 has three losses then a win
- **THEN** trust is 0.600, 0.500, 0.429, 0.375 then 0.444
- **AND** layers: SIM; basis: design

#### Scenario: SCORE-02
- **WHEN** the same article arrives at trust 0.60 and then at 0.38
- **THEN** the first allows a 5% buy and the second no buy
- **AND** layers: SIM; basis: design

#### Scenario: SCORE-03
- **WHEN** the stock returns -2% while SPY returns -3%
- **THEN** the source records a win
- **AND** layers: SIM; basis: design

#### Scenario: SCORE-04
- **WHEN** two equal sources at 3 of 5 share one loss
- **THEN** each has trust 3/5.5, or 0.545
- **AND** layers: SIM; basis: design

#### Scenario: SCORE-05
- **WHEN** a story arrives through an aggregated feed
- **THEN** the original publisher is scored
- **AND** layers: SIM; basis: design

#### Scenario: SCORE-06
- **WHEN** a sale was forced by a rule change
- **THEN** no source score changes
- **AND** layers: SIM; basis: design

#### Scenario: SCORE-07
- **WHEN** a source is below 0.40
- **THEN** its calls are tracked without money and can restore its trust
- **AND** layers: SIM; basis: design

#### Scenario: SCORE-08
- **WHEN** the same close is processed twice across a restart
- **THEN** the score changes once
- **AND** layers: SIM; basis: design

### Requirement: Full runs and records are audited
The suite SHALL reconcile every stored trade, broker order, rule and report, and SHALL replay complete eventful and quiet windows.

#### Scenario: AUD-01
- **WHEN** each broker buy is inspected
- **THEN** it has exactly one stored reason and a working news link
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: AUD-02
- **WHEN** each stored trade is inspected
- **THEN** it exists at the broker with matching shares and price
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: AUD-03
- **WHEN** the account is replayed in time order
- **THEN** cash is never negative and any cap breach is followed by a trim
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: AUD-04
- **WHEN** each position is inspected
- **THEN** it closed within the limit active at that time
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: AUD-05
- **WHEN** profit is totalled
- **THEN** starting cash plus realised and unrealised profit less fees equals broker equity
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: AUD-06
- **WHEN** each session is inspected
- **THEN** its report was sent before the open
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: E2E-01
- **WHEN** three sessions combine good, duplicate, dead-link and rumour news, a partial fill, a duplicate run, losses, a 5% rule change, a fake email, a restart and a feed outage
- **THEN** every related case holds and AUD-01 to AUD-06 pass
- **AND** layers: SIM; basis: required

#### Scenario: E2E-02
- **WHEN** no news qualifies in the whole window
- **THEN** there are no trades, every report is sent and the dashboard works
- **AND** layers: SIM; basis: required
