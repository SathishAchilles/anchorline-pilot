# Spec Delta

## Purpose

Ensures the suite reports honestly, covers every captured case and can prove that its own checks detect broken behaviour.

## ADDED Requirements

### Requirement: Results are honest and complete
The suite SHALL report every catalogue case as passed, failed, not run or human-confirmed, with evidence or a reason.

#### Scenario: RES-01
- **WHEN** a case cannot run because of market hours, access or missing evidence
- **THEN** it is reported as not run with the reason
- **AND** layers: SIM; basis: design

#### Scenario: RES-02
- **WHEN** any case fails or any required case is not run
- **THEN** the release check exits non-zero
- **AND** layers: SIM; basis: design

#### Scenario: RES-03
- **WHEN** a catalogue case has no implementation, or an implementation has no catalogue case
- **THEN** the coverage check fails and names it
- **AND** layers: SIM; basis: design

#### Scenario: RES-04
- **WHEN** results are written
- **THEN** no key, access code or full email address appears in them
- **AND** layers: SIM; basis: design

### Requirement: Checks are proven to detect faults
The suite SHALL test every checker against one correct and one faulty evidence sample before it is trusted.

#### Scenario: RES-05
- **WHEN** a checker receives its correct sample
- **THEN** it passes
- **AND** layers: SIM; basis: design

#### Scenario: RES-06
- **WHEN** a checker receives its faulty sample
- **THEN** it fails with a message naming the case
- **AND** layers: SIM; basis: design
