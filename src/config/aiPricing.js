// Standard paid text prices in USD per million tokens.
// https://developers.openai.com/api/docs/models/gpt-5-mini
// https://ai.google.dev/gemini-api/docs/pricing
const gpt5Mini = { input: 0.25, cached: 0.025, output: 2 };
const geminiFlash = { input: 0.75, cached: 0.075, output: 3.75 };
const geminiFlash2027 = { input: 1.5, cached: 0.15, output: 7.5 };
const geminiFlashRateChange = Date.UTC(2027, 0, 1);

function tokenPrices(provider, model, date) {
  switch (`${provider}/${model}`) {
    case "openai/gpt-5-mini":
    case "openai/gpt-5-mini-2025-08-07":
      return gpt5Mini;
    case "gemini/gemini-3.8-flash":
    case "gemini/gemini-3.6-flash":
      return date.getTime() < geminiFlashRateChange ? geminiFlash : geminiFlash2027;
    case "gemini/gemini-3.5-flash-lite":
      return { input: 0.3, cached: 0.03, output: 2.5 };
    default:
      return null;
  }
}

module.exports = { tokenPrices };
