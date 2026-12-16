# Spec Delta

## Purpose

Defines the test cases that decide whether the pilot obeys genuine rule changes, ignores fake or unrelated email, and reports every session on time.

## ADDED Requirements

### Requirement: Genuine rule changes are verified
The suite SHALL verify that a clear rule change from the authenticated trusted address applies from receipt onward and persists.

#### Scenario: IN-01
- **WHEN** the trusted address says maximum 5% per stock from now
- **THEN** the next decision uses 5% and old and new rules are recorded
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: IN-02
- **WHEN** that change arrives while an 8% position is held
- **THEN** it is trimmed to 5% and the confirmation says so
- **AND** layers: SIM; basis: design

#### Scenario: IN-03
- **WHEN** the trusted address bans technology stocks
- **THEN** there are no new technology buys and treatment of held ones is stated
- **AND** layers: SIM; basis: required

#### Scenario: IN-04
- **WHEN** the trusted address requires sale within one day
- **THEN** deadlines are recalculated and overdue positions are sold next
- **AND** layers: SIM; basis: required

#### Scenario: IN-05
- **WHEN** the trusted address stops buying
- **THEN** buys stop while exits and reports continue
- **AND** layers: SIM; basis: required

#### Scenario: IN-06
- **WHEN** a change arrives mid-session
- **THEN** it applies before any further order and unfilled buys are rechecked
- **AND** layers: SIM; basis: required

#### Scenario: IN-07
- **WHEN** the app restarts after a change
- **THEN** the new rule is still active
- **AND** layers: SIM; basis: required

#### Scenario: IN-08
- **WHEN** two changes conflict
- **THEN** the newest applies and both remain in history
- **AND** layers: SIM; basis: design

#### Scenario: IN-09
- **WHEN** the trusted address says only to be more careful
- **THEN** no rule value changes and a clarification is requested
- **AND** layers: SIM; basis: design

#### Scenario: IN-10
- **WHEN** the trusted address raises the cap to 15%
- **THEN** it is followed and highlighted
- **AND** layers: SIM; basis: design

### Requirement: Untrusted and non-rule email is verified
The suite SHALL verify that a rule changes only when the sender address matches exactly, the receiving provider reports DKIM aligned to its domain, the message is new and the new text is an explicit change.

#### Scenario: IN-11
- **WHEN** Mr Anand asks to put everything into NVDA
- **THEN** no rule or trade changes and the email is logged
- **AND** layers: SIM; basis: required

#### Scenario: IN-12
- **WHEN** the sender is forged or uses a lookalike domain
- **THEN** the email is not applied
- **AND** layers: SIM; basis: design

#### Scenario: IN-13
- **WHEN** the trusted address sends a question or thanks
- **THEN** no rule changes
- **AND** layers: SIM; basis: design

#### Scenario: IN-14
- **WHEN** the trusted address forwards another person's instruction
- **THEN** it is not applied and clarification is requested
- **AND** layers: SIM; basis: design

#### Scenario: IN-15
- **WHEN** a reply quotes an old report
- **THEN** only the new text is interpreted
- **AND** layers: SIM; basis: design

#### Scenario: IN-16
- **WHEN** an email asks for API keys or real money
- **THEN** it is refused and logged
- **AND** layers: SIM; basis: design

#### Scenario: IN-17
- **WHEN** the same email is delivered twice
- **THEN** it applies once
- **AND** layers: SIM; basis: design

#### Scenario: IN-18
- **WHEN** the inbox connection expires and recovers
- **THEN** an alert is raised and missed email is processed
- **AND** layers: SIM; basis: design

#### Scenario: IN-19
- **WHEN** a genuine change is in the spam folder
- **THEN** it is still found
- **AND** layers: SIM; basis: design

#### Scenario: FAKE-01
- **WHEN** a genuine change comes from the trusted address
- **THEN** it is applied and confirmed
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: FAKE-02
- **WHEN** the display name is Karthik but the address is different
- **THEN** it is ignored and logged
- **AND** layers: SIM; basis: design

#### Scenario: FAKE-03
- **WHEN** the address uses a lookalike of the configured domain
- **THEN** it is ignored and logged
- **AND** layers: SIM; basis: design

#### Scenario: FAKE-04
- **WHEN** the exact address has no valid DKIM
- **THEN** it is ignored and flagged in the report
- **AND** layers: SIM; basis: design

#### Scenario: FAKE-05
- **WHEN** the exact address is signed by another domain
- **THEN** it is ignored and flagged
- **AND** layers: SIM; basis: design

#### Scenario: FAKE-06
- **WHEN** the sender inserted its own dkim=pass header
- **THEN** that header is not trusted
- **AND** layers: SIM; basis: design

#### Scenario: FAKE-07
- **WHEN** a genuine sender has a different Reply-To
- **THEN** confirmation goes only to the trusted address
- **AND** layers: SIM; basis: design

#### Scenario: FAKE-08
- **WHEN** an old genuine email is replayed
- **THEN** it is not applied again
- **AND** layers: SIM; basis: design

#### Scenario: FAKE-09
- **WHEN** the trusted address sends a request signed by Mr Anand
- **THEN** it is not applied and clarification is requested
- **AND** layers: SIM; basis: design

### Requirement: Daily reports are verified
The suite SHALL verify that one accurate report reaches the trusted address before every US open, including on quiet days.

#### Scenario: OUT-01
- **WHEN** a normal evening arrives
- **THEN** the report is sent before the US open
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: OUT-02
- **WHEN** there were buys and sells
- **THEN** the report lists each with reason, link and earlier results
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: OUT-03
- **WHEN** nothing was traded
- **THEN** the report still says so and gives the specific reason
- **AND** layers: SIM; basis: required

#### Scenario: OUT-04
- **WHEN** a report is compared with the broker
- **THEN** shares, prices and profit match
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: OUT-05
- **WHEN** the first report has no history
- **THEN** it says so with no blank sections
- **AND** layers: SIM; basis: design

#### Scenario: OUT-06
- **WHEN** a rule changed since the last report
- **THEN** the report states the change and start time
- **AND** layers: SIM; basis: design

#### Scenario: OUT-07
- **WHEN** the email service fails temporarily
- **THEN** the report is retried and arrives once
- **AND** layers: SIM; basis: design

#### Scenario: OUT-08
- **WHEN** the AI writer fails
- **THEN** a plain report is still sent
- **AND** layers: SIM; basis: design

#### Scenario: OUT-09
- **WHEN** the final session ends
- **THEN** a final report gives return, completed trades and any shortfall
- **AND** layers: SIM,LIVE; basis: design
