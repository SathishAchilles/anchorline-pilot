# Spec Delta

## Purpose

Defines the checks performed in real Chrome at a supplied URL to confirm the three dashboard views are reachable, private, accurate and consistent.

## ADDED Requirements

### Requirement: Dashboard views are verified
The suite SHALL open the supplied URL in real Chrome and verify the investment head, family and owner views.

#### Scenario: UI-01
- **WHEN** the link opens in a fresh signed-out browser and at phone width
- **THEN** it loads and every view is reachable with the supplied codes
- **AND** layers: CHROME; basis: required

#### Scenario: UI-02
- **WHEN** Karthik's view opens
- **THEN** every trade shows its reason and link, and daily cost is shown
- **AND** layers: CHROME; basis: required

#### Scenario: UI-03
- **WHEN** daily cost is inspected
- **THEN** AI, hosting, data and email appear for each day, including zero items
- **AND** layers: SIM; basis: required

#### Scenario: UI-04
- **WHEN** the family view opens
- **THEN** it shows only that family's share, value and gain
- **AND** layers: CHROME; basis: required

#### Scenario: UI-05
- **WHEN** all 14 family values are added
- **THEN** they equal the portfolio to the cent
- **AND** layers: SIM,LIVE; basis: design

#### Scenario: UI-06
- **WHEN** a family user changes the family ID in the URL
- **THEN** no other family or Karthik data is shown
- **AND** layers: CHROME; basis: design

#### Scenario: UI-07
- **WHEN** Mr Anand's view opens
- **THEN** it shows overall value, return and progress without trade detail
- **AND** layers: CHROME; basis: required

#### Scenario: UI-08
- **WHEN** the three views are compared
- **THEN** their portfolio total and as-of time agree
- **AND** layers: CHROME; basis: design

#### Scenario: UI-09
- **WHEN** the broker is unreachable
- **THEN** last known values are marked stale and never shown as zero
- **AND** layers: SIM; basis: design

#### Scenario: UI-10
- **WHEN** there are no trades
- **THEN** a useful empty state is shown
- **AND** layers: SIM; basis: design

#### Scenario: UI-11
- **WHEN** page source, network traffic and repository history are searched
- **THEN** no secret is found
- **AND** layers: CHROME,LIVE; basis: design

### Requirement: Live journeys are verified in Chrome
The suite SHALL follow complete journeys in real Chrome at the supplied URL and capture a screenshot for every case.

#### Scenario: WEB-01
- **WHEN** the supplied URL opens signed out
- **THEN** it loads without errors
- **AND** layers: CHROME; basis: required

#### Scenario: WEB-02
- **WHEN** Karthik's view is walked through
- **THEN** every trade has a reason and result, and daily cost is shown
- **AND** layers: CHROME; basis: required

#### Scenario: WEB-03
- **WHEN** every news link is clicked
- **THEN** the article opens and mentions the company, and support for the reason is marked for human review
- **AND** layers: CHROME; basis: required

#### Scenario: WEB-04
- **WHEN** the dashboard is compared with the broker's read-only records
- **THEN** shares, prices, cash and equity match
- **AND** layers: CHROME; basis: required

#### Scenario: WEB-05
- **WHEN** the family ID in the URL is changed
- **THEN** other families stay hidden
- **AND** layers: CHROME; basis: design

#### Scenario: WEB-06
- **WHEN** Mr Anand's view opens
- **THEN** its total equals Karthik's view
- **AND** layers: CHROME; basis: required

#### Scenario: WEB-07
- **WHEN** the operator sends the genuine 5% email supplied by the suite
- **THEN** the dashboard shows the new rule and the next order obeys it
- **AND** layers: CHROME; basis: required

#### Scenario: WEB-08
- **WHEN** the operator sends the same rule from an untrusted address
- **THEN** the rule is unchanged and the rejection is visible
- **AND** layers: CHROME; basis: design

#### Scenario: WEB-09
- **WHEN** the operator compares the received report with the dashboard
- **THEN** the operator's confirmation is recorded as human-confirmed
- **AND** layers: CHROME; basis: required

#### Scenario: WEB-10
- **WHEN** one trade is followed from news to buy, sale, score and report
- **THEN** details agree at every step
- **AND** layers: CHROME; basis: required

#### Scenario: WEB-11
- **WHEN** the pages are refreshed at phone width
- **THEN** content is readable with no duplicate trades
- **AND** layers: CHROME; basis: design

#### Scenario: WEB-12
- **WHEN** console and network activity are inspected
- **THEN** there are no errors or exposed keys
- **AND** layers: CHROME; basis: design
