// boot.ts: the very first file of the island page (index.html loads THIS, not main.ts).
// Why: several files read their saved data the moment they are loaded. If the browser storage was wiped, the backup file must be put back BEFORE that happens. A normal "import" is always loaded first, so main.ts is loaded here afterwards with a dynamic import, once the restore is done.

// The backup helpers: restore the data if the storage was wiped, and keep the backup file up to date.
import { moveOldKeys, restoreIfWiped, startBackup } from "./backup";

// The start sequence.
async function boot(): Promise<void> {
  // 0. Move data saved under the old project name to the new name.
  moveOldKeys();
  // 1. Put the saved data back if it is gone (needs the Rust backup file).
  await restoreIfWiped();
  // 2. Start keeping the backup up to date (also catches everything the island writes while it starts).
  startBackup();
  // 3. Now load the island itself; from here on it finds its data in the storage as usual.
  await import("./main");
}

// Go. A failure shows in the console as usual.
void boot();
