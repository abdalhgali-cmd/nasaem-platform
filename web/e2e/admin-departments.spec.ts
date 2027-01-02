import { test, expect, type Browser, type Page } from "@playwright/test";
import { loginAsSeededAdmin } from "./helpers";

// Staff departments (Umrah PR-6): a manager adds an employee to a department
// and turns auto-assignment on; the employee sees only their own availability
// and can switch it off. Uses the HOTEL department and restores it after, so
// other specs' claim flows are untouched. Synthetic staff only.
const BACKEND = "http://localhost:5000";
const WEB = "http://localhost:3000";
const headers = { Origin: WEB };

async function employeePage(browser: Browser, admin: Page) {
  const email = `dept-employee-${Date.now()}@nasaem-platform.local`;
  const password = "Staff@12345";
  const created = await admin.request.post(`${BACKEND}/api/users`, { headers, data: { fullName: `موظف قسم ${Date.now()}`, email, password, role: "EMPLOYEE" } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  expect((await page.request.post(`${BACKEND}/api/auth/login`, { data: { email, password } })).ok()).toBeTruthy();
  return { context, page, user: (await created.json()).data as { id: string; fullName: string } };
}

test("manager: members and auto-assignment per department; employee: own availability only", async ({ browser, page: admin }) => {
  await loginAsSeededAdmin(admin);
  const employee = await employeePage(browser, admin);
  try {
    await admin.goto("/admin/assignments");
    const hotel = admin.getByTestId("department-HOTEL");
    await expect(hotel).toBeVisible();
    await hotel.getByTestId("department-HOTEL-add").selectOption(employee.user.id);
    await expect(hotel.getByText(employee.user.fullName)).toBeVisible();
    // Server-confirmed: the box changes once the save succeeds.
    await hotel.getByTestId("department-HOTEL-auto").click();
    await expect(hotel.getByTestId("department-HOTEL-auto")).toBeChecked();
    const saved = (await (await admin.request.get(`${BACKEND}/api/staff-departments`)).json()).data.departments.find((d: { key: string }) => d.key === "HOTEL");
    expect(saved.autoAssign).toBe(true);
    expect(saved.members.map((m: { userId: string }) => m.userId)).toContain(employee.user.id);

    await employee.page.goto(`${WEB}/admin/assignments`);
    const mine = employee.page.getByTestId("my-availability");
    await expect(mine).toBeVisible();
    await expect(employee.page.getByTestId("departments-manager")).toHaveCount(0);
    await mine.getByRole("checkbox").click();
    await expect(mine.getByRole("checkbox")).not.toBeChecked();
    await expect(mine.getByRole("status")).toContainText("لن تُسند إليك");
    const after = (await (await admin.request.get(`${BACKEND}/api/staff-departments`)).json()).data.departments.find((d: { key: string }) => d.key === "HOTEL");
    expect(after.members.find((m: { userId: string }) => m.userId === employee.user.id).available).toBe(false);
    expect((await employee.page.request.put(`${BACKEND}/api/staff-departments/HOTEL`, { headers, data: { autoAssign: true } })).status()).toBe(403);
  } finally {
    await admin.request.put(`${BACKEND}/api/staff-departments/HOTEL`, { headers, data: { autoAssign: false, members: [] } });
    await employee.context.close();
  }
});
