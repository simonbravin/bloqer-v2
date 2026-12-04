import { verifyWorkspaceNavigationDatabase } from "../../../../packages/services/src/testing/workspace-navigation-fixture";

export default async function setup() {
  await verifyWorkspaceNavigationDatabase();
}
