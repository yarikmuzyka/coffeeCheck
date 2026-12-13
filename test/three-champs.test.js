import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildThreeChampsRawLot,
  fetchThreeChampsLots,
  parseThreeChampsCategory,
  THREE_CHAMPS_NEW_URL,
  THREE_CHAMPS_URL,
} from '../lib/new-lots/sources/three-champs.js'

// Trimmed copies of the real Shop-Express markup.

function card({ id, slug, title, process, price, available = true }) {
  return `<div class="product-block product-with-image product-${id} max-4 desktop-4${available ? ' available' : ''}" data-product-url="/shop/${slug}/" data-filter-type="buttons">
  <a class="wishlist-block icon" href="#"><span class="icon empty"><img data-src="/Templates/heart.svg" src="data:image/png;base64,AAAA" alt="Додати в обране" /></span></a>
  <div class="product-image scaleto">
    <div class="product-attribute-item attribute-text"><div class="attribute-name" data-name="${process}"><span>${process}</span></div></div>
    <a href="/shop/${slug}/"><picture class="native-image">
      <img src="/WebCache/Media/3champsroastery/_assets/macap/filter%20new/${slug}.png" alt="${title}" title="${title}" loading="lazy" />
    </picture></a>
  </div>
  <div class="product-name"><a href="/shop/${slug}/">${title}</a></div>
  <div class="product-price">${price} ₴</div>
</div>`
}

function productLd({ name, weight, grind, price, inStock = true, country, process, profile }) {
  return `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org/',
    '@type': 'Product',
    name,
    image: ['https://3champsroastery.com.ua/Media/3champsroastery/macap/filter new/x.png'],
    additionalProperty: [
      { '@type': 'PropertyValue', name: 'Країна походження', value: country },
      { '@type': 'PropertyValue', name: 'Профіль смаку', value: profile },
      { '@type': 'PropertyValue', name: 'Обробка', value: process },
      { '@type': 'PropertyValue', name: 'Вага', value: weight },
      { '@type': 'PropertyValue', name: 'Помол', value: grind },
    ],
    offers: {
      '@type': 'Offer',
      priceCurrency: 'UAH',
      price: String(price),
      availability: `https://schema.org/${inStock ? 'InStock' : 'OutOfStock'}`,
    },
  })}</script>`
}

const CATEGORY_HTML = `<html><body>
<script type="application/ld+json">{"@type":"Organization","name":"3 Champs"}</script>
${card({ id: 7740448, slug: 'keniya-21-filtr', title: 'Кенія 21 фільтр', process: 'Мита', price: 450 })}
${card({ id: 7740476, slug: 'kolumbiya-5-filtr', title: 'Колумбія 56 фільтр', process: 'Натуральна', price: 820 })}
${card({ id: 7740389, slug: 'kolumbiya-bez-kofeinu-2-filtr', title: 'Колумбія Без кофеїну 2 фільтр', process: 'Термал шок', price: 478 })}
${card({ id: 7740663, slug: 'el-salvador-17-espreso', title: 'Ель-Сальвадор 17 еспресо', process: 'Натуральна', price: 430 })}
${card({ id: 7740900, slug: 'ruanda-1-filtr', title: 'Руанда 1 фільтр', process: 'Мита', price: 400, available: false })}
</body></html>`

const NEW_HTML = card({ id: 7740389, slug: 'kolumbiya-bez-kofeinu-2-filtr', title: 'Колумбія Без кофеїну 2 фільтр', process: 'Термал шок', price: 478 })

const KENYA_PAGE = [
  productLd({ name: 'Кенія 21 фільтр У Зерні 250 г', weight: '250 г', grind: 'у зерні', price: 450, country: 'Кенія', process: 'мита', profile: 'ягідний' }),
  productLd({ name: 'Кенія 21 фільтр У Зерні 1 кг', weight: '1 кг', grind: 'у зерні', price: 1800, inStock: false, country: 'Кенія', process: 'мита', profile: 'ягідний' }),
  productLd({ name: 'Кенія 21 фільтр ПОМОЛ: клевер, 250 г', weight: '250 г', grind: 'клевер', price: 435, country: 'Кенія', process: 'мита', profile: 'ягідний' }),
  productLd({ name: 'Кенія 21 фільтр ПОМОЛ: V60, 1 кг', weight: '1 кг', grind: 'V60', price: 1800, country: 'Кенія', process: 'мита', profile: 'ягідний' }),
].join('\n')

const COLOMBIA_56_PAGE = productLd({
  name: 'Колумбія 56 фільтр У Зерні 250 г', weight: '250 г', grind: 'у зерні', price: 820, country: 'Колумбія', process: 'мита', profile: 'квітковий',
})

const DECAF_PAGE = productLd({
  name: 'Колумбія Без кофеїну 2 фільтр У Зерні 250 г', weight: '250 г', grind: 'у зерні', price: 478, country: 'Колумбія', process: 'термал шок', profile: 'ягідний',
})

function response(body, { status = 200 } = {}) {
  return { ok: status >= 200 && status < 300, status, text: async () => body }
}

function fakeFetch(routes) {
  return async (url) => {
    const handler = routes[url]
    if (!handler) return response('not found', { status: 404 })
    return typeof handler === 'function' ? handler() : handler
  }
}

const ROUTES = {
  [THREE_CHAMPS_URL]: response(CATEGORY_HTML),
  [THREE_CHAMPS_NEW_URL]: response(NEW_HTML),
  'https://3champsroastery.com.ua/shop/keniya-21-filtr/': response(KENYA_PAGE),
  'https://3champsroastery.com.ua/shop/kolumbiya-5-filtr/': response(COLOMBIA_56_PAGE),
  'https://3champsroastery.com.ua/shop/kolumbiya-bez-kofeinu-2-filtr/': response(DECAF_PAGE),
}

const byName = (lots, name) => lots.find((lot) => lot.name === name)

test('3 Champs: the bag photo gives the title, not the wishlist icon', () => {
  const cards = parseThreeChampsCategory(CATEGORY_HTML)
  assert.deepEqual(cards.map((item) => item.title), [
    'Кенія 21 фільтр',
    'Колумбія 56 фільтр',
    'Колумбія Без кофеїну 2 фільтр',
    'Ель-Сальвадор 17 еспресо',
    'Руанда 1 фільтр',
  ])
  assert.equal(cards[0].imageUrl, 'https://3champsroastery.com.ua/WebCache/Media/3champsroastery/_assets/macap/filter%20new/keniya-21-filtr.png')
  assert.equal(cards[4].isAvailable, false)
})

test('3 Champs: espresso is skipped and grinds of one weight become one package', async () => {
  const lots = await fetchThreeChampsLots({ fetchImpl: fakeFetch(ROUTES) })
  assert.ok(!lots.some((lot) => /еспресо/i.test(lot.name)))

  const kenya = byName(lots, 'Кенія 21')
  assert.equal(kenya.source, 'three-champs')
  assert.equal(kenya.roasterName, '3 Champs')
  assert.equal(kenya.externalId, '7740448')
  assert.equal(kenya.productUrl, 'https://3champsroastery.com.ua/shop/keniya-21-filtr/')
  assert.equal(kenya.originCountry, 'Kenya')
  assert.deepEqual(kenya.processNames, ['washed'])
  assert.deepEqual(kenya.tastingNotes, ['ягідний'])
  assert.deepEqual(kenya.packageSizes, ['250 г', '1 кг'])
  // The whole-bean price, not the cheaper clever grind; 1 кг is in stock through V60.
  assert.equal(kenya.price, 450)
  assert.equal(kenya.isAvailable, true)
})

test('3 Champs: the product property wins over the card label, the title adds decaf', async () => {
  const lots = await fetchThreeChampsLots({ fetchImpl: fakeFetch(ROUTES) })
  assert.deepEqual(byName(lots, 'Колумбія 56').processNames, ['washed'])
  assert.deepEqual(byName(lots, 'Колумбія Без кофеїну 2').processNames, ['thermal shock', 'decaf'])
})

test('3 Champs: lots from the Новинки subcategory get the badge', async () => {
  const lots = await fetchThreeChampsLots({ fetchImpl: fakeFetch(ROUTES) })
  assert.equal(byName(lots, 'Колумбія Без кофеїну 2').sourceBadge, 'Новинка')
  assert.equal(byName(lots, 'Кенія 21').sourceBadge, null)
})

test('3 Champs: a lot without its product page still comes from the card', async () => {
  const lots = await fetchThreeChampsLots({ fetchImpl: fakeFetch(ROUTES) })
  const rwanda = byName(lots, 'Руанда 1')
  assert.equal(rwanda.originCountry, 'Rwanda')
  assert.deepEqual(rwanda.processNames, ['washed'])
  assert.equal(rwanda.price, 400)
  assert.equal(rwanda.isAvailable, false)
})

test('3 Champs: a sold-out card stays unavailable even if a grind is in stock', () => {
  const [card_] = parseThreeChampsCategory(card({ id: 1, slug: 'a', title: 'Кенія 1 фільтр', process: 'Мита', price: 400, available: false }))
  const lot = buildThreeChampsRawLot(card_, [{ '@type': 'Product', offers: { price: '400', availability: 'https://schema.org/InStock' } }])
  assert.equal(lot.isAvailable, false)
})

test('3 Champs: an empty category is an error', async () => {
  await assert.rejects(
    fetchThreeChampsLots({ fetchImpl: fakeFetch({ [THREE_CHAMPS_URL]: response('<html></html>') }) }),
    /No filter lots found/,
  )
})
