import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchMadHeadsLots, parseMadHeadsProducts } from '../lib/new-lots/sources/mad-heads.js'

const variant = (slug, roast, size, price, availability = 'InStock') => ({
  slug, price_retail: price, availability, is_visible: true,
  options: [{ option: { id: roast } }, { option: { property_id: 42, label: size } }],
})
const product = {
  id: 42, label: 'Test Colombia', category_id: 3, is_visible: true,
  variants: [
    variant('espresso', 1, '250 г', 300),
    variant('filter-250-sold', 318398, '250 г', 400, 'OutOfStock'),
    variant('filter-250', 318398, '250 г', 500),
    variant('filter-1000', 318398, '1 кг', 1800),
  ],
}

test('Mad Heads keeps only filter coffee and prefers an available variant per size', () => {
  const [lot, ...rest] = parseMadHeadsProducts([product, { ...product, category_id: 4 }])
  assert.equal(rest.length, 0)
  assert.equal(lot.productUrl, 'https://madheadscoffee.com/p/filter-250')
  assert.deepEqual(lot.packages.map(({ grams, price, isAvailable }) => [grams, price, isAvailable]), [[250, 500, true], [1000, 1800, true]])
})

test('Mad Heads rejects duplicate pages rather than reconciling a partial catalog', async () => {
  const data = [{ data: { catalog: { products: [product], count: { total: 2, pages: 2 } } } }]
  const fetchImpl = async () => new Response(`<script>const data = ${JSON.stringify(data)}; Promise.all([])</script>`)
  await assert.rejects(fetchMadHeadsLots({ fetchImpl }), /catalog is incomplete/)
})
