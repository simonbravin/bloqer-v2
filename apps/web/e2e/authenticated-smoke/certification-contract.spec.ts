import { expect, test } from "./fixtures";

test("switching the client contract clears the previous workbook and sheet", async ({ page }) => {
  const path = "/proyectos/a00000f0-0000-4000-8000-0000000000f0/certificaciones";
  await page.goto(path);
  await expect(page).toHaveURL(/\/login(?:[?/]|$)/);
  await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_USER_EMAIL!);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(path + "$"), { timeout: 30_000 });

  await page.getByRole("radio", { name: /^Presupuesto oficial/ }).click();
  await page.getByRole("button", { name: "Confirmar modalidad" }).click();
  await page.getByRole("button", { name: "Cargar presupuesto oficial" }).click();
  const dialog = page.getByRole("dialog", { name: "Presupuesto oficial" });
  const contract = dialog.getByRole("combobox", { name: "Contrato de cliente" });
  await contract.click();
  await page.getByRole("option", { name: /^00000102/ }).click();
  await expect(dialog).toContainText("150,00 ARS");
  const file = dialog.getByLabel("Archivo XLSX");
  const sheet = dialog.getByLabel("Nombre de la hoja");
  // No upload or parser call. Exercise the browser's native file input lifecycle.
  await file.setInputFiles({
    name: "oferta.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from("local selection"),
  });
  await sheet.fill("Oferta");
  await expect(file).toHaveValue(/oferta\.xlsx$/);
  await expect(sheet).toHaveValue("Oferta");
  await contract.click();
  await page.getByRole("option", { name: /^00000101/ }).click();
  await expect(dialog).toContainText("100,02 ARS");
  await expect(file).toHaveValue("");
  await expect(sheet).toHaveValue("");
});
