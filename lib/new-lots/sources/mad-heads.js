import { parseExpressionAt } from 'acorn'
import {
  cleanLotName, isNonFilterProduct, lotKey, mergePackageVariants, normalizeCountry,
  normalizePrice, parseWeightGrams, requestText, splitProcessNames,
} from '../normalize.js'

export const MAD_HEADS_SOURCE = 'mad-heads'
const BASE = 'https://madheadscoffee.com'
const CATALOG = `${BASE}/catalog/c=3&o=318398`

// Read the site's SvelteKit payload as data, never execute its script.
function literal(node) {
  if (node?.type === 'Literal') return node.value
  if (node?.type === 'ArrayExpression') return node.elements.map(literal)
  if (node?.type === 'ObjectExpression') {
    return Object.fromEntries(node.properties
      .filter((p) => p.type === 'Property' && !p.computed && p.kind === 'init')
      .map((p) => [p.key.name ?? p.key.value, literal(p.value)]))
  }
  return null
}

export function readMadHeadsCatalog(html) {
  const payload = html.match(/const data\s*=\s*(\[.*?\]);\s*Promise\.all/s)?.[1]
  if (!payload) throw new Error('Mad Heads catalog data is missing')
  const nodes = literal(parseExpressionAt(payload, 0, { ecmaVersion: 'latest' }))
  const catalog = nodes?.find((node) => node?.data?.catalog)?.data.catalog
  if (!Array.isArray(catalog?.products) || !Number.isInteger(catalog.count?.pages)
      || !Number.isInteger(catalog.count?.total)) throw new Error('Invalid Mad Heads catalog')
  return catalog
}

export function parseMadHeadsProducts(products) {
  return products.flatMap((product) => {
    if (product.category_id !== 3 || !product.is_visible || !product.label || isNonFilterProduct(product.label)) return []
    const variants = (product.variants ?? []).flatMap((variant) => {
      const options = (variant.options ?? []).map((entry) => entry.option).filter(Boolean)
      if (!variant.is_visible || !options.some((option) => option.id === 318398)) return []
      if (!/^[\w-]+$/.test(variant.slug ?? '')) return []
      const grams = parseWeightGrams(options.find((option) => option.property_id === 42)?.label)
      const price = normalizePrice(variant.price_retail)
      if (!grams || !price) return []
      return [{ slug: variant.slug, grams, price, isAvailable: variant.availability === 'InStock' }]
    })
    if (!variants.length) return []
    const sizes = new Map()
    for (const variant of variants) {
      const previous = sizes.get(variant.grams)
      if (!previous || (variant.isAvailable && !previous.isAvailable)
          || (variant.isAvailable === previous.isAvailable && variant.price < previous.price)) sizes.set(variant.grams, variant)
    }
    const packages = [...sizes.values()].sort((a, b) => a.grams - b.grams)
    const link = packages.find((pack) => pack.isAvailable) ?? packages[0]
    const fields = (label) => (product.characteristics ?? [])
      .filter(({ option }) => option?.property?.label === label)
      .map(({ option }) => option.label).filter(Boolean)
    const photo = product.photos?.[0]
    return [{
      source: MAD_HEADS_SOURCE, externalId: String(product.id), roasterName: 'Mad Heads',
      name: cleanLotName(product.label), lotKey: lotKey(product.label),
      productUrl: `${BASE}/p/${link.slug}`,
      imageUrl: /^\/s\/1\/p\/\d+\/\d+\/$/.test(photo?.path ?? '') && /^(png|jpe?g|webp)$/i.test(photo?.ext ?? '')
        ? `https://api.madheadscoffee.com/cdn${photo.path}medium.${photo.ext}` : null,
      originCountry: normalizeCountry(fields('Країна')[0]),
      processNames: splitProcessNames(fields('Спосіб обробки')),
      tastingNotes: fields('Профіль смаку'),
      isAvailable: packages.some((pack) => pack.isAvailable),
      packages,
    }]
  })
}

export async function fetchMadHeadsLots(options = {}) {
  const fetchPage = async (page) => readMadHeadsCatalog(
    await requestText(page === 1 ? CATALOG : `${CATALOG}&p=${page}`, options),
  )
  const first = await fetchPage(1)
  if (first.count.pages < 1 || first.count.pages > 10) throw new Error('Unexpected Mad Heads page count')
  const rest = await Promise.all(Array.from({ length: first.count.pages - 1 }, (_, i) => fetchPage(i + 2)))
  const products = [first, ...rest].flatMap((page) => page.products)
  if (products.length !== first.count.total || new Set(products.map(({ id }) => id)).size !== products.length) {
    throw new Error('Mad Heads catalog is incomplete')
  }
  const lots = mergePackageVariants(parseMadHeadsProducts(products))
  if (!lots.length) throw new Error('No Mad Heads filter coffee lots found')
  return lots
}
