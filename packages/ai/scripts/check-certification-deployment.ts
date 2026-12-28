import { checkCertificateModel } from "../src/document-extraction/contract-certificate-deployment";

// The application still supports manual and local spreadsheet workflows during a provider outage.
void checkCertificateModel(process.env).then((status) => {
  if (status !== "skipped") console.log("[certificate-ai] " + status);
});
