"use client";
import { useEffect, useState } from "react";
import type { Freshness } from "../server/dashboard-types";
import { ageMinutes, duration, istDateTime, staleness } from "./format";

/** Rendered on the server, then re-checked each minute so a tab left open also warns. Uses elapsed time, not the reader's clock. */
export function StaleWatch({ freshness }: { freshness: Freshness }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    setElapsed(0);
    const id = setInterval(() => setElapsed(Date.now() - start), 60_000);
    return () => clearInterval(id);
  }, [freshness.checkedAt]);
  const why = staleness(freshness, elapsed);
  if (!why) return null;
  const age = ageMinutes(freshness, elapsed);
  return (
    <div className="stale" data-testid="stale-banner" role="alert">
      <strong>{why === "broker" && age !== null ? `The broker cannot be reached. These figures are ${duration(age)} old` : age === null ? "No figures have been read yet" : `These figures are ${duration(age)} old`}</strong>
      <p>
        {why === "broker" ? "The last try to read new figures failed." : "The US market is open, so prices have probably moved since."}
        {freshness.asOf && ` What you see is the last reading, from ${istDateTime(freshness.asOf)}.`} Reload the page to check again.
      </p>
    </div>
  );
}
