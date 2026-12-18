// Vision-OCR обход CAPTCHA: скриншот картинки → vision-модель → текст → fill → submit.
// Использует OpenAI-совместимый API (chat/completions с image_url).
const log = (...args) => console.log(`[${new Date().toISOString()}] [captcha]`, ...args);

const captchaInput =
  'input[data-qa="account-captcha-input"], input[data-qa*="captcha"][data-qa*="input"], input[data-qa="captcha-answer"], input[name="captcha"], input[placeholder*="картин"], input[aria-label*="картин" i]';
// Кнопка капчи lives в модалке поверх формы логина. Общий `button[type="submit"]`
// матчит кнопку логина под оверлеем и Playwright упирался в pointer interception.
// Поэтому сначала ищем только кнопку внутри оверлея капчи, а не всю страницу.
const captchaSubmit =
  '[data-qa*="captcha"] button[type="submit"], button[data-qa="account-captcha-submit"], button[data-qa*="captcha"][data-qa*="submit"], button[data-qa="captcha-submit"], button:has-text("Отправить")';
// Кнопка формы логина под оверлеем — fallback, допустимый только когда оверлей снят.
const pageSubmit = '[data-qa="submit-button"], button[type="submit"]';

/** Текст капчи: символы A-Z/a-z/0-9 и цифры, без пробелов и дефисов. */
function captchaChars(value) {
  if (typeof value !== 'string') return undefined;
  return value
}

/** Показана ли CAPTCHA: картинка ещё в DOM или поле ввода ответа видно. */
export async function captchaVisible(page) {
  const picture = page.locator('[data-qa="account-captcha-picture"], img[src*="/captcha/picture"]').first();
  if ((await picture.count()) > 0 && (await picture.isVisible().catch(() => false))) return true;
  return await page.locator(captchaInput).first().isVisible().catch(() => false);
}

/**
 * Пытается пройти CAPTCHA на странице HH.
 * 1. Находит элемент картинки CAPTCHA.
 * 2. Делает скриншот.
 * 3. Отправляет в vision-модель для распознавания текста.
 * 4. Вписывает текст и нажимает «Отправить».
 * Возвращает true если CAPTCHA была решена (код-поле появился).
 */
export async function solveCaptcha(page, { timeout = 30_000, ocrTimeout = 180_000 } = {}) {
  const captchaBox = await findCaptchaImage(page);
  if (!captchaBox) {
    log('no captcha image found');
    return false;
  }

  const buffer = await captchaBox.screenshot({ timeout: 10_000 });
  const base64 = buffer.toString('base64');
  log(`screenshot ${buffer.length} bytes, sending to vision model`);

  const text = await recognizeCaptcha(base64, { timeout: ocrTimeout });
  if (!text || typeof text !== 'string') {
    log(`vision model returned no text (raw=${JSON.stringify(text ?? null)})`);
    return false;
  }
  log(`recognized: ${JSON.stringify(text)}`);

  const input = page.locator(captchaInput).first();
  await input.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => undefined);
  if (!(await input.isVisible())) {
    log('captcha input not visible');
    return false;
  }
  await input.fill(text);

  // Кнопка капчи может быть внутри модалки; общий submit формы логина лежит под
  // оверлеем, поэтому на него идём только когда оверлея уже нет.
  let clicked = false;
  for (const selector of [captchaSubmit, pageSubmit]) {
    const submit = page.locator(selector).first();
    if ((await submit.count()) === 0) continue;
    const overlaid = await page
      .locator('[data-qa="modal-overlay"], [class*="modal-overlay"]')
      .first()
      .isVisible()
      .catch(() => false);
    if (selector === pageSubmit && overlaid) {
      log(`skipping ${selector}: modal overlay on top`);
      continue;
    }
    try {
      await submit.click({ timeout: 5_000 });
      clicked = true;
      break;
    } catch {
      log(`click failed on ${selector}`);
    }
  }
  if (!clicked) {
    log('no captcha submit clicked, pressing Enter');
    await input.press('Enter');
  }

  // Ждём исчезновения CAPTCHA (картинки или инпута) / появления код-поля
  await page
    .waitForFunction(
      () =>
        !document.querySelector('[data-qa="account-captcha-picture"]') &&
        !document.querySelector('input[aria-label*="картин" i]') &&
        !document.querySelector('input[name="captcha"]'),
      { timeout }
    )
    .catch(() => undefined);
  log('captcha submitted');
  return true;
}

/** Находит элемент картинки CAPTCHA. */
async function findCaptchaImage(page) {
  const candidates = [
    '[data-qa="account-captcha-picture"]',
    '[data-qa*="captcha"][data-qa*="picture"]',
    '[data-qa="captcha-image"]',
    '[data-qa="captcha"] img',
    'img[alt*="captcha" i]',
    'img[src*="/captcha/picture"]',
    '[class*="captcha"] img',
  ];
  for (const selector of candidates) {
    const loc = page.locator(selector).first();
    if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) return loc;
  }
  return undefined;
}

/** Отправляет base64 картинки в vision-модель, возвращает распознанный текст. */
async function recognizeCaptcha(base64, { timeout = 180_000 } = {}) {
  // URL может быть базовым (/v1) или полным (/v1/chat/completions).
  // Приводим к полному пути chat/completions.
  const baseUrl = process.env.CAPTCHA_AI_URL ?? 'https://api.openai.com/v1';
  const url = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const key = process.env.CAPTCHA_AI_KEY;
  const model = process.env.CAPTCHA_AI_MODEL ?? 'gpt-4o';
  if (!key) {
    log('CAPTCHA_AI_KEY not set');
    return undefined;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(timeout),
    body: JSON.stringify({
      model,
      messages: [
        {
          role: 'system',
          content:
            'Ты читаешь текст с картинки CAPTCHA. Это не перевод и не описание картинки: ' +
            'выводи побайчно те же символы, что нарисованы, по порядку слева направо. ' +
            'Обычно это 4–6 символов: латиница (A-Z, a-z), цифры (0-9) и иногда кириллица. ' +
            'Никаких слов, пробелов, дефисов, точек и пояснений — только сами символы. ' +
            'Формат ответа: JSON {"text": "<символы>"}. Если символ не разобрать — верни похожий по очертаниям.',
        },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Прочитай нарисованные символы и верни JSON {"text": "..."}.' },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${base64}` } },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    log(`vision model HTTP ${response.status}: ${body.slice(0, 300)}`);
    return undefined;
  }
  const data = await response.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) return undefined;
  // Пробуем JSON, если не JSON — парсим как текст
  const raw = String(content).trim();
  try {
    const parsed = JSON.parse(raw);
    const text = typeof parsed.text === 'string' ? parsed.text.trim() : undefined;
    return text && text.length <= 16 ? text : undefined;
  } catch {
    // Fallback: модель вернула не JSON. Пробуем очистить от markdown/пробелов.
    const cleaned = raw
      .replace(/^[\s`"']+|[\s`"']$/g, '')
      .replace(/^text\s*[:=]\s*/i, '')
      .replace(/[\s]/g, '');
    return cleaned.length > 0 && cleaned.length <= 16 ? cleaned : undefined;
  }
}