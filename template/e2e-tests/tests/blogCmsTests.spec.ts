import { expect, test } from "@playwright/test";
import { logUserIn, signUserUp } from "./utils";

const admin = { email: "cms-admin@test.com", password: "password123" };
const suffix = Date.now().toString();
const authorName = `CMS Author ${suffix}`;
const tagName = `CMS Tag ${suffix}`;
const postTitle = `CMS Draft ${suffix}`;
const postSlug = `cms-draft-${suffix}`;

test.describe.serial("Blog CMS", () => {
  test.beforeEach(async ({ page }) => {
    await signUserUp({ page, user: admin });
    await logUserIn({ page, user: admin });
  });

  test("admin creates, publishes, and withdraws a post", async ({ page }) => {
    await page.goto("/admin/blog/authors");
    await page.getByLabel("Author name").fill(authorName);
    await page.getByLabel("Author slug").fill(`cms-author-${suffix}`);
    await page.getByRole("button", { name: "Create" }).click();
    await expect(page.getByText(authorName)).toBeVisible();

    await page.goto("/admin/blog/tags");
    await page.getByLabel("Tag name").fill(tagName);
    await page.getByLabel("Tag slug").fill(`cms-tag-${suffix}`);
    await page.getByRole("button", { name: "Create" }).click();
    await expect(page.getByText(tagName)).toBeVisible();

    await page.goto("/admin/blog/new");
    await page.getByLabel("Title").fill(postTitle);
    await page.getByLabel("Slug").fill(postSlug);
    await page.getByLabel("Excerpt").fill("A CMS test excerpt.");
    await page.getByLabel("Author").selectOption({ label: authorName });
    await page.getByText(tagName, { exact: true }).click();
    await page
      .getByLabel("Markdown content")
      .fill("# Published from the CMS\n\nSafe **Markdown** content.");
    await page.getByRole("button", { name: "Save post" }).click();
    await page.waitForURL("**/admin/blog");

    await page.goto(`/blog/${postSlug}`);
    await expect(page.getByText("404")).toBeVisible();

    await page.goto("/admin/blog");
    const row = page
      .getByText(postTitle)
      .locator("..", { hasText: postTitle })
      .locator("..");
    await row.getByRole("button", { name: "Publish" }).click();
    await page.goto(`/blog/${postSlug}`);
    await expect(page.getByRole("heading", { name: postTitle })).toBeVisible();
    await expect(page.getByText("Published from the CMS")).toBeVisible();

    await page.goto("/admin/blog");
    await page
      .getByText(postTitle)
      .locator("..")
      .locator("..")
      .getByRole("button", { name: "Unpublish" })
      .click();
    await page.goto(`/blog/${postSlug}`);
    await expect(page.getByText("404")).toBeVisible();
  });
});
