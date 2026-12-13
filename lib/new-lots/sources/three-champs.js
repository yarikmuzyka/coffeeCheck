import {
  cleanLotName,
  cleanText,
  decodeHtmlEntities,
  isNonFilterProduct,
  KNOWN_PROCESS_NAMES,
  lotKey,
  mapWithConcurrency,
  mergePackageVariants,
  normalizeCountry,
  normalizePrice,
  parseWeightGrams,
  requestText,
  splitProcessNames,
} from '../normalize.js'

export const THREE_CHAMPS_SOURCE = 'three-champs'
export const THREE_CHAMPS_ROASTER = '3 Champs'
export const THREE_CHAMPS_BASE = 'https://3champsroastery.com.ua'
export const THREE_CHAMPS_URL = `${THREE_CHAMPS_BASE}/shop/kava-pid-filtr/`
export const THREE_CHAMPS_NEW_URL = `${THREE_CHAMPS_BASE}/shop/kava-pid-filtr/novinki/`

// Shop-Express shop. The filter category renders every product card on one
// page with the process label, price and stock class. Each product page holds
// one schema.org Product per grind × weight combination (250 г, 1 кг) with
// price, stock, country and process, so packages come from there.
// The "Новинки" subcategory marks new lots.

function absoluteUrl(path) {
  if (!path) return null
  // Card paths are already percent-encoded, schema.org image paths are not.
  let url = decodeHtmlEntities(path)
  try {
    url = encodeURI(decodeURI(url))
  } catch {
    url = encodeURI(url)
  }
  return url.startsWith('http') ? url : `${THREE_CHAMPS_BASE}${url}`
}

/** Splits the category page into product cards. */
export function parseThreeChampsCategory(html) {
  const blocks = String(html).split(/<div class="product-block /).slice(1)
  const cards = []
  for (const block of blocks) {
    const classes = block.slice(0, block.indexOf('"'))
    const path = block.match(/data-product-url="([^"]+)"/)?.[1]
    if (!path) continue
    // The bag photo is the only image served from /WebCache/; other images are icons.
    const photo = block.match(/<img[^>]+src="(\/WebCache\/[^"]+)"[^>]*>/)
    const title = cleanText(decodeHtmlEntities(photo?.[0].match(/\balt="([^"]+)"/)?.[1] ?? ''))
    if (!title) continue
    cards.push({
      id: classes.match(/\bproduct-(\d+)\b/)?.[1] ?? path,
      path,
      title,
      processLabel: decodeHtmlEntities(block.match(/class="attribute-name" data-name="([^"]*)"/)?.[1] ?? ''),
      price: normalizePrice(block.match(/([\d\s]+)\s*₴/)?.[1]),
      imageUrl: absoluteUrl(photo?.[1]),
      isAvailable: /(^|\s)available(\s|$)/.test(classes) && !/\b(not-available|unavailable|out-of-stock)\b/.test(classes),
    })
  }
  return cards
}

export function isThreeChampsFilterCard(card) {
  return Boolean(card?.title) && !isNonFilterProduct(card.title)
}

/** schema.org Product entries of a product page, one per grind × weight. */
export function parseThreeChampsProductPage(html) {
  const products = []
  for (const match of String(html).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    let data
    try {
      data = JSON.parse(match[1])
    } catch {
      continue
    }
    for (const item of Array.isArray(data) ? data : [data]) {
      if (item?.['@type'] === 'Product') products.push(item)
    }
  }
  return products
}

function property(product, name) {
  return (product.additionalProperty ?? []).find((entry) => entry?.name === name)?.value ?? null
}

function offer(product) {
  return Array.isArray(product.offers) ? product.offers[0] : product.offers
}

function isWholeBean(product) {
  return /зерн/i.test(property(product, 'Помол') ?? '')
}

/**
 * One package per weight. The price is the whole-bean one (some grinds are
 * cheaper); the weight is available when any grind of it is in stock.
 */
export function threeChampsPackages(products) {
  const byGrams = new Map()
  for (const product of products) {
    const grams = parseWeightGrams(property(product, 'Вага'))
    const current = offer(product)
    const price = normalizePrice(current?.price)
    const wholeBean = isWholeBean(product)
    const isAvailable = /InStock/i.test(current?.availability ?? '')
    const existing = byGrams.get(grams)
    if (!existing) {
      byGrams.set(grams, { grams, price, isAvailable, wholeBean })
      continue
    }
    existing.isAvailable = existing.isAvailable || isAvailable
    if (price === null) continue
    if ((wholeBean && !existing.wholeBean) || existing.price === null
        || (wholeBean === existing.wholeBean && price < existing.price)) {
      existing.price = price
      existing.wholeBean = wholeBean
    }
  }
  return [...byGrams.values()].map(({ grams, price, isAvailable }) => ({ grams, price, isAvailable }))
}

/** One raw lot from a category card and, when it loaded, its product page. */
export function buildThreeChampsRawLot(card, products = [], newPaths = new Set()) {
  const first = products[0]
  const country = first ? property(first, 'Країна походження') : null
  const process = first ? property(first, 'Обробка') : null
  const profile = first ? property(first, 'Профіль смаку') : null
  const packages = products.length
    ? threeChampsPackages(products)
    : [{ grams: null, price: card.price, isAvailable: card.isAvailable }]

  return {
    source: THREE_CHAMPS_SOURCE,
    externalId: String(card.id),
    roasterName: THREE_CHAMPS_ROASTER,
    name: cleanLotName(card.title),
    lotKey: lotKey(card.title),
    productUrl: absoluteUrl(card.path),
    imageUrl: card.imageUrl ?? absoluteUrl(Array.isArray(first?.image) ? first.image[0] : first?.image),
    originCountry: normalizeCountry(country) ?? normalizeCountry(card.title),
    region: null,
    // The product property is more reliable than the card label: they disagree on some lots.
    // The title adds what the property leaves out ("Колумбія Без кофеїну 2" is a decaf).
    processNames: [...new Set([
      ...splitProcessNames(process || card.processLabel),
      ...splitProcessNames(card.title).filter((name) => KNOWN_PROCESS_NAMES.has(name)),
    ])],
    tastingNotes: profile ? [cleanText(profile)] : [],
    badges: newPaths.has(card.path) ? ['Новинка'] : [],
    isAvailable: card.isAvailable && packages.some((pack) => pack.isAvailable),
    packages,
  }
}

export async function fetchThreeChampsLots({ fetchImpl, timeoutMs, concurrency = 4 } = {}) {
  const html = await requestText(THREE_CHAMPS_URL, { fetchImpl, timeoutMs })
  const cards = parseThreeChampsCategory(html).filter(isThreeChampsFilterCard)

  // The "Новинки" list and product pages are best effort: without them a lot
  // still comes from its card, only without the badge or exact packages.
  let newPaths = new Set()
  try {
    const newHtml = await requestText(THREE_CHAMPS_NEW_URL, { fetchImpl, timeoutMs })
    newPaths = new Set(parseThreeChampsCategory(newHtml).map((card) => card.path))
  } catch {
    newPaths = new Set()
  }

  const rawLots = await mapWithConcurrency(cards, concurrency, async (card) => {
    let products = []
    try {
      products = parseThreeChampsProductPage(await requestText(absoluteUrl(card.path), { fetchImpl, timeoutMs }))
    } catch {
      products = []
    }
    return buildThreeChampsRawLot(card, products, newPaths)
  })

  const lots = mergePackageVariants(rawLots)
  if (lots.length === 0) throw new Error('No filter lots found — the page layout may have changed')
  return lots
}
