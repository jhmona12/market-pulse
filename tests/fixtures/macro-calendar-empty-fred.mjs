// CLI test: no network and no generated data in the working tree.
const scenario = process.env.MACRO_CALENDAR_TEST_SCENARIO;
const row = (reference, release) => `<tr><td>${reference}</td><td>${release}</td><td>08:30 AM</td></tr>`;
globalThis.fetch = async (input) => {
  const url = new URL(input);
  if (url.hostname === "fred.stlouisfed.org") return new Response("<table></table>");
  if (url.hostname === "www.bls.gov") {
    if (scenario !== "official") return new Response("", { status: 403 });
    const date = url.pathname.endsWith("/cpi.htm") ? "Jan. 13, 2027"
      : url.pathname.endsWith("/ppi.htm") ? "Jan. 14, 2027" : "Jan. 8, 2027";
    return new Response(`<table>${row("December 2026", date)}</table>`);
  }
  if (url.hostname === "www.bea.gov") return new Response("<table></table>");
  if (url.hostname === "www.federalreserve.gov") return new Response(
    '<h4>2027 FOMC Meetings</h4><div class="fomc-meeting__month"><strong>May</strong></div><div class="fomc-meeting__date">4-5</div>');
  throw new Error("Unexpected fixture URL: " + url.hostname);
};
