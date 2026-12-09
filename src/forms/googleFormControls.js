const { getQuestion } = require("../utils/getQuestion");

const NAVIGATION_TIMEOUT = 10_000;
const DROPDOWN_TIMEOUT = 4_000;

async function ensureAriaChecked(locator, desiredState = "true") {
  await locator.waitFor({ state: "visible" });

  const currentState = await locator.getAttribute("aria-checked");

  if (currentState === desiredState) {
    return;
  }

  await locator.click();
  await locator.and(locator.page().locator(`[aria-checked="${desiredState}"]`))
    .waitFor({ state: "visible", timeout: 5_000 });
}

async function selectOption(page, questionTitle, optionLabel) {
  const question = getQuestion(page, questionTitle, { control: page.getByRole("listbox") });
  const listbox = question.getByRole("listbox");
  const expanded = listbox.and(page.locator('[aria-expanded="true"]'));
  // Google Forms can keep a hidden copy of an option in the question.
  const option = question.getByRole("option", { name: optionLabel, exact: true }).filter({ visible: true });
  const closeDropdown = async () => {
    await page.keyboard.press("Escape");
    await expanded.waitFor({ state: "hidden", timeout: 2_000 });
  };

  try {
    await listbox.scrollIntoViewIfNeeded({ timeout: DROPDOWN_TIMEOUT });
    if (!(await expanded.count())) await listbox.click({ timeout: DROPDOWN_TIMEOUT });

    try {
      await option.click({ timeout: DROPDOWN_TIMEOUT });
    } catch (error) {
      if (error.name !== "TimeoutError") throw error;
      // The popup can close or stay hidden as Google Forms restores a draft.
      if (await expanded.count()) await closeDropdown();
      await listbox.click({ timeout: DROPDOWN_TIMEOUT });
      await option.click({ timeout: DROPDOWN_TIMEOUT });
    }

    try {
      await expanded.waitFor({ state: "hidden", timeout: 300 });
    } catch (error) {
      if (error.name !== "TimeoutError") throw error;
      // Selecting an autosaved option can leave the dropdown open.
      await closeDropdown();
    }
  } catch (error) {
    if (page.isClosed() || error.message.includes("Target page, context or browser has been closed")) {
      throw new Error(`The form browser closed while selecting "${optionLabel}" for ${questionTitle}.`, { cause: error });
    }
    if (error.name === "TimeoutError" || error.message.includes("strict mode violation")) {
      throw new Error(`Could not select "${optionLabel}" for ${questionTitle}. Check the dropdown in the open form.`, { cause: error });
    }
    throw error;
  }
}

async function advanceToSection(page, currentSection, nextSection, nextQuestion, onProgress) {
  onProgress(`Moving from ${currentSection} to ${nextSection}...`);
  try {
    await page.getByRole("button", { name: "Next", exact: true }).click({ timeout: NAVIGATION_TIMEOUT });
    await nextQuestion.waitFor({ state: "visible", timeout: NAVIGATION_TIMEOUT });
  } catch (error) {
    throw new Error(`Could not reach ${nextSection} from ${currentSection}. Check the open form for missing answers or a changed route.`, { cause: error });
  }
}

async function confirmEmail(page, onProgress) {
  onProgress("Confirming email inclusion...");
  await ensureAriaChecked(
    page.getByRole("checkbox", {
      name: /^Record\s+\S+@\S+\s+as the email to be included with my response$/
    })
  );
}

function getSubmissionConfirmation(page) {
  return page.getByText(/^(?:Your response has been recorded\.?|Thanks for filling out (?:the|this) form\b.*|Submit another response)$/i).first();
}

async function finishForm(page, autoSubmit, onProgress) {
  if (autoSubmit) {
    onProgress("Submitting the form...");
    try {
      await page.getByRole("button", { name: "Submit", exact: true }).click({ timeout: NAVIGATION_TIMEOUT });
      await getSubmissionConfirmation(page).waitFor({ state: "visible", timeout: NAVIGATION_TIMEOUT });
    } catch (error) {
      throw new Error("Could not confirm submission. Check the open form before retrying.", { cause: error });
    }
    onProgress("Form successfully submitted!");
    return { success: true, submitted: true };
  }
  onProgress("Form fields filled up to Final page. Ready for review/submit.");
  return { success: true, submitted: false };
}

module.exports = { ensureAriaChecked, selectOption, advanceToSection, confirmEmail, finishForm, getSubmissionConfirmation };
