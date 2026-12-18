# Spec Delta

## Purpose

Defines the test cases that decide whether the pilot obeys genuine rule changes, ignores fake or unrelated email, and reports every session on time.

## ADDED Requirements

### Requirement: Genuine rule changes are verified
The suite SHALL verify that a clear rule change from the authenticated trusted address applies from receipt onward, or from the start it names, and persists.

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


### Requirement: Dated rule changes are verified
The suite SHALL verify that a rule change with a start or end date from the trusted address takes effect at that time on the exchange calendar, never earlier, and that the reply, report and dashboard say when.

#### Scenario: D-01
- **WHEN** the trusted address dates a change for a later session
- **THEN** it is stored as pending, the current rules stay in force until that session opens, and it then applies
- **AND** layers: UNIT,SIM; basis: required

#### Scenario: D-02
- **WHEN** the start is relative (tomorrow, Monday, the next session, after today's close)
- **THEN** it is worked out from when the email arrived, using the Indian date for calendar words
- **AND** layers: UNIT; basis: design

#### Scenario: D-03
- **WHEN** the weekday and the date disagree
- **THEN** nothing changes and the reply asks which day is meant
- **AND** layers: UNIT; basis: design

#### Scenario: D-04
- **WHEN** a numeric date reads both ways, or has no year
- **THEN** an ambiguous one is asked about; without a year the nearest such date is used
- **AND** layers: UNIT; basis: design

#### Scenario: D-05
- **WHEN** a time is given without a time zone
- **THEN** nothing changes and the reply asks IST or ET; with a zone the exact instant is used
- **AND** layers: UNIT; basis: design

#### Scenario: D-06
- **WHEN** the AI returns start words that are not in the email
- **THEN** the change is not applied and the reply asks for the date
- **AND** layers: UNIT; basis: design

#### Scenario: D-07
- **WHEN** no start is given, or the email says now
- **THEN** the change applies at once, as before
- **AND** layers: UNIT; basis: required

#### Scenario: D-08
- **WHEN** the start date has already passed
- **THEN** the change applies at once and the reply says so
- **AND** layers: UNIT,SIM; basis: design

#### Scenario: D-09
- **WHEN** the start is a weekend or exchange holiday
- **THEN** it starts with the next session, which the reply names
- **AND** layers: UNIT,SIM; basis: design

#### Scenario: D-10
- **WHEN** the start is after the pilot's last session
- **THEN** nothing is scheduled and the reply says it would never take effect
- **AND** layers: UNIT,SIM; basis: design

#### Scenario: D-11
- **WHEN** a start gives a date and no time
- **THEN** it starts at that session's 9:30 am New York open, shown in ET and IST
- **AND** layers: UNIT; basis: design

#### Scenario: D-12
- **WHEN** the change has an end (until Wednesday, today only)
- **THEN** it lasts to the close of that day, then the earlier values come back unless a later email changed them
- **AND** layers: UNIT,SIM; basis: design

#### Scenario: D-13
- **WHEN** the end is not after the start, or is after the pilot
- **THEN** the first is asked about; the second is cut to the pilot's end
- **AND** layers: UNIT,SIM; basis: design

#### Scenario: D-14
- **WHEN** a later email changes a field that an earlier pending change sets
- **THEN** the newest email wins; the earlier one drops that field, or is cancelled, and the reply says so
- **AND** layers: UNIT,SIM; basis: design

#### Scenario: D-15
- **WHEN** the trusted address cancels a scheduled change
- **THEN** it is cancelled and never applies; if none is pending the reply says so
- **AND** layers: UNIT,SIM; basis: design

#### Scenario: D-16
- **WHEN** a change that applies now follows a pending change to the same field
- **THEN** the newest email wins: the pending change no longer sets that field
- **AND** layers: SIM; basis: design

#### Scenario: D-17
- **WHEN** two pending changes start at the same moment
- **THEN** both apply, in the order the emails arrived
- **AND** layers: UNIT,SIM; basis: design

#### Scenario: D-18
- **WHEN** a run stops between recording a start and saving the rules
- **THEN** the next run finishes it without applying it twice or emailing twice
- **AND** layers: SIM; basis: design

#### Scenario: D-19
- **WHEN** a pending lower limit starts
- **THEN** holdings above it are trimmed at the first check after it starts, not before
- **AND** layers: SIM; basis: required

#### Scenario: D-20
- **WHEN** a lower limit is pending
- **THEN** buys before it starts are sized to it, so they are not trimmed when it starts
- **AND** layers: UNIT,SIM; basis: design

#### Scenario: D-21
- **WHEN** an email is read after its start because the inbox was down
- **THEN** it applies at once and both the arrival and effect times are recorded
- **AND** layers: UNIT,SIM; basis: design

#### Scenario: D-22
- **WHEN** a change is scheduled
- **THEN** the reply gives the start in ET and IST and says the current rules apply until then
- **AND** layers: SIM; basis: required

#### Scenario: D-23
- **WHEN** a change is pending
- **THEN** the daily report and the dashboard list it apart from the rules in force
- **AND** layers: SIM; basis: design

#### Scenario: D-24
- **WHEN** a trade was bought before a limit changed
- **THEN** it records the limit in force when bought and is judged against that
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
