/* Start the RoomDeck bridge (start.bat) hidden when Windows starts.
   Usage: node scripts/autostart.cjs            -> add
          node scripts/autostart.cjs --remove   -> remove            */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const remove = process.argv.includes('--remove');
const root = path.resolve(__dirname, '..');
const startup = path.join(os.homedir(), 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
const target = path.join(startup, 'RoomDeckBridge.vbs');

if (process.platform !== 'win32') {
  console.error('This helper is for Windows only. On the desktop app, use Settings -> Start RoomDeck when Windows starts.');
  process.exit(1);
}
if (remove) {
  try { fs.unlinkSync(target); console.log('Removed the RoomDeck bridge startup entry.'); } catch { console.log('No RoomDeck bridge startup entry was found.'); }
  process.exit(0);
}
fs.mkdirSync(startup, { recursive: true });
const bat = path.join(root, 'start.bat');
const vbs = [
  'Set shell = CreateObject("WScript.Shell")',
  `shell.CurrentDirectory = "${root.replace(/"/g, '""')}"`,
  `shell.Run """${bat.replace(/"/g, '""')}""", 0, False`,
  ''
].join('\r\n');
fs.writeFileSync(target, vbs, 'utf8');
console.log(`RoomDeck bridge will start hidden when Windows starts.\nEntry: ${target}\nTo undo: npm run autostart:remove`);
