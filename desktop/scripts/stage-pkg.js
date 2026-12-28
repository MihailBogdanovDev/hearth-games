// The pure part of staging (desktop/scripts/stage.js): the package.json written into desktop/app/.
// It must mirror the root's name/version/dependencies/workspaces so the root package-lock.json (copied beside it)
// stays valid for `npm ci`: the packaged app then ships exactly the versions CI tested, never a fresh caret resolution.

/** @param {Record<string, any>} rootPkg @param {Record<string, any>} desktopPkg */
export function appPackageJson(rootPkg, desktopPkg) {
  return {
    name: rootPkg.name, // the lock's root entry is keyed on this; `productName` carries the display name
    productName: "Back Alley Arcade",
    version: rootPkg.version,
    description: desktopPkg.description,
    author: "Back Alley Arcade",
    type: "module",
    main: "main.js",
    workspaces: rootPkg.workspaces, // games/* are workspaces in the lock; they are staged beside it
    dependencies: rootPkg.dependencies, // express, socket.io, qrcode, nipplejs
  };
}
