import { expect, it } from "vitest";
import { publisherOf } from "../../../src/adapters/news";
it("SCORE-05 scores the site a story lives on, not the service that passed it on", () => {
  expect(publisherOf("fiscal.ai", "https://www.marketscreener.com/news/x")).toBe("MarketScreener"); expect(publisherOf("fiscal.ai", "https://natlawreview.com/a")).toBe("natlawreview.com");
  expect(publisherOf("benzinga", "https://www.benzinga.com/a")).toBe("Benzinga"); expect(publisherOf("fiscal.ai", "https://notsec.gov.evil.example/a")).toBe("notsec.gov.evil.example");
});
