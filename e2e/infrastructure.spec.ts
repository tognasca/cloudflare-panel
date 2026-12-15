import { expect, test } from "@playwright/test";

test("renders the monitoring page and preserves Cloudflare navigation", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Visão geral" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("INFRA_SNAPSHOT_PATH");
  await page.getByRole("button", { name: /CLOUDFLARE/ }).click();
  await expect(page).toHaveURL(/\/cloudflare$/);
});

test("rejects cross-site administrative calls", async ({ request }) => {
  const response = await request.post("http://127.0.0.1:33127/api/trpc/auth.logout", {
    headers: { "Sec-Fetch-Site": "cross-site", Origin: "https://example.test" },
  });
  expect(response.status()).toBe(403);
});

test("switches themes and keeps monitoring usable on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Ativar tema claro" }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await expect(page.getByRole("heading", { name: "Visão geral" })).toBeVisible();
  expect(await page.locator("body").evaluate(body => body.scrollWidth)).toBeLessThanOrEqual(390);
});
