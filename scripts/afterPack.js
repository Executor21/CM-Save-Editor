// Embeds the app icon (build/app.ico) and version info into the packaged .exe, replacing Electron's default icon.
// Pure JS (resedit), so it also works when the Windows build is made on Linux, where electron-builder cannot edit the exe.
const fs = require("fs");
const path = require("path");
const ResEdit = require("resedit");

exports.default = async function (context) {
  if (context.electronPlatformName !== "win32") return;
  const pkg = require(path.join(__dirname, "..", "package.json"));
  const [a, b, c] = pkg.version.split(".").map(Number);
  const exePath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath));
  const res = ResEdit.NtExecutableResource.from(exe);
  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(__dirname, "..", "build", "app.ico")));
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, groups.length ? groups[0].id : 1, groups.length ? groups[0].lang : 1033, iconFile.icons.map(i => i.data));
  const vis = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  if (vis.length) {
    const vi = vis[0];
    vi.setFileVersion(a, b, c, 0, 1033); vi.setProductVersion(a, b, c, 0, 1033);
    vi.setStringValues({ lang: 1033, codepage: 1200 }, {
      ProductName: "CM Save Editor", FileDescription: "CM Save Editor for Championship Manager 01/02 saved games", CompanyName: "Executor21",
      LegalCopyright: "© 2026 Executor21", FileVersion: `${pkg.version}.0`, ProductVersion: `${pkg.version}.0`, OriginalFilename: "CM Save Editor.exe", InternalName: "CM Save Editor",
    });
    vi.outputToResourceEntries(res.entries);
  }
  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.log("  • icon and version embedded into", path.basename(exePath));
};
