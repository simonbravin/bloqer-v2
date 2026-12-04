/** Pathname portion of a nav href (without query string). */
function navHrefPathname(href: string): string {
  const idx = href.indexOf("?");
  return idx === -1 ? href : href.slice(0, idx);
}

export function isNavLinkActive(
  pathname: string,
  href: string,
  options?: { matchExact?: boolean },
): boolean {
  const hrefPath = navHrefPathname(href);

  // Account detail (extracto) keeps Cuentas active in the Tesorería subnav.
  if (hrefPath === "/tesoreria/cuentas" && pathname.startsWith("/tesoreria/cuentas/")) {
    return true;
  }

  // Transfer form/historial keep Cuentas active (entry point lives under Cuentas).
  if (
    hrefPath === "/tesoreria/cuentas" &&
    (pathname === "/tesoreria/transferencias" || pathname.startsWith("/tesoreria/transferencias/"))
  ) {
    return true;
  }

  if (options?.matchExact) {
    return pathname === hrefPath;
  }

  return pathname === hrefPath || pathname.startsWith(`${hrefPath}/`);
}
