import { readFile, writeFile, rename, unlink } from "node:fs/promises";
import { RESEARCH_MEMORY_FILE, loadResearchMemory, updateResearchMemory } from "../snapshot/research-memory.mjs";

// This CLI runs only after the workflow independently confirms live Pages.
// Memory is optional: a read/write failure must not block publishing fresh prices.
const file = process.env.RESEARCH_MEMORY_PATH || RESEARCH_MEMORY_FILE;
const tmp = `${file}.${process.pid}.tmp`;
try {
  const snapshot = JSON.parse(await readFile("data/snapshot.json", "utf8"));
  const status = JSON.parse(await readFile("data/refresh-status.json", "utf8"));
  const previous = await loadResearchMemory(file);
  const next = updateResearchMemory(previous, snapshot, status);
  if (next.lastConfirmedSnapshotAt !== previous.lastConfirmedSnapshotAt) {
    await writeFile(tmp, JSON.stringify(next) + "\n");
    await rename(tmp, file);
    console.log(`Research memory retained ${next.entries.length} dated findings (${Buffer.byteLength(JSON.stringify(next))} bytes).`);
  } else {
    console.log("Research memory unchanged: no newer verified snapshot.");
  }
} catch {
  await unlink(tmp).catch(() => {});
  console.warn("::warning title=Research memory unchanged::Could not update the optional memory file; retained the prior file. Fresh dashboard publication is unaffected.");
}
