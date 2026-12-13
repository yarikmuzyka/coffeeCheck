import Link from 'next/link'
import { prisma } from '../../lib/prisma.js'
import { requireUser } from '../../lib/auth.js'
import { buildNewCoffeeHref, filterAndSortLots, matchesFeedFilters, newLotCutoff, uniqueSorted } from '../../lib/new-lot-feed.js'
import { removeWishedLot, saveWishedLot } from '../../lib/new-lot-actions.js'
import { COFFEE_PROCESSES_INCLUDE } from '../../lib/coffee-processes.js'
import { recommendLots, sortByRecommendation } from '../../lib/lot-recommendations.js'
import HobaPicker from './HobaPicker.jsx'
import FeedControls from './FeedControls.jsx'
import LoadMoreLots from './LoadMoreLots.jsx'

const LOTS_PER_BATCH = 12

export const dynamic = 'force-dynamic'

// Пояснення до емодзі в кутку фото пачки (див. lotMarker).
const LEGEND = [
  ['🎯', 'під твій смак'],
  ['🤩', 'пив, 4.5+'],
  ['🙂', 'пив, 3.5–4.4'],
  ['😐', 'пив, 2.5–3.4'],
  ['😖', 'пив, нижче 2.5'],
  ['🤔', 'пив, без оцінки'],
]

function formatPrice(value, currency = 'UAH') {
  if (value == null) return 'Ціну не вказано'
  return new Intl.NumberFormat('uk-UA', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(value)
}

function lotMeta(lot) {
  return [lot.originCountry, lot.region, lot.processNames.join(' + ')].filter(Boolean).join(' · ') || 'Деталі уточнюються'
}

function formatDate(value) {
  return new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short' }).format(value)
}

function filterHref(tab, filters = {}) {
  const params = new URLSearchParams()
  if (tab !== 'new') params.set('tab', tab)
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value)
  const query = params.toString()
  return query ? `/new-lots?${query}` : '/new-lots'
}

function LotImage({ lot, marker }) {
  return (
    <div className="new-lot-media">
      {lot.imageUrl ? (
        <img className="new-lot-image" src={lot.imageUrl} alt={`Пачка ${lot.name}`} loading="lazy" referrerPolicy="no-referrer" />
      ) : (
        <div className="new-lot-image new-lot-image--empty" aria-hidden="true">V60</div>
      )}
      {marker && (
        <span className="new-lot-marker" title={marker.label}>
          <span aria-hidden="true">{marker.emoji}</span> {marker.short ?? marker.label}
        </span>
      )}
    </div>
  )
}

function LotCard({ lot, isWished, wishCreatedAt, recommendation }) {
  const recommended = recommendation?.recommended
  const marker = recommendation?.marker
  return (
    <article className={`new-lot-card card${recommended ? ' new-lot-card--match' : ''}`}>
      <LotImage lot={lot} marker={marker} />
      <div className="new-lot-card__copy">
        <div className="new-lot-card__eyebrow">
          <span>{lot.roasterName}</span>
          {lot.sourceBadge && <span className="pill">{lot.sourceBadge}</span>}
          {!lot.isAvailable && <span className="pill new-lot-pill--muted">Не в продажу</span>}
        </div>
        <h2>{lot.name}</h2>
        <p className="meta">{lotMeta(lot)}</p>
        {lot.tastingNotes.length > 0 && <p className="new-lot-notes">{lot.tastingNotes.join(', ')}</p>}
        {recommended && recommendation.reasonText && (
          <p className="new-lot-why">Під твій смак: {recommendation.reasonText}</p>
        )}
        <p className="new-lot-seen">
          {wishCreatedAt ? `У списку з ${formatDate(wishCreatedAt)}` : `Знайдено ${formatDate(lot.firstSeenAt)}`}
          {lot.packageSizes.length > 0 ? ` · ${lot.packageSizes.join(' / ')}` : ''}
        </p>
      </div>
      <div className="new-lot-card__actions">
        <strong>{formatPrice(lot.price, lot.currency)}</strong>
        <div className="new-lot-card__buttons">
          <a className="btn btn--ghost" href={lot.productUrl} target="_blank" rel="noreferrer">До магазину ↗</a>
          {isWished ? (
            <>
              <Link className="btn btn--primary" href={buildNewCoffeeHref(lot.id)}>Купив — у колекцію</Link>
              <form action={removeWishedLot}>
                <input type="hidden" name="lotId" value={lot.id} />
                <button className="btn btn--ghost lot-wish-toggle" type="submit" aria-label="Прибрати зі списку">
                  <span className="lot-wish-toggle__saved" aria-hidden="true">У списку</span>
                  <span className="lot-wish-toggle__remove" aria-hidden="true">Прибрати зі списку</span>
                </button>
              </form>
            </>
          ) : (
            <form action={saveWishedLot}>
              <input type="hidden" name="lotId" value={lot.id} />
              <button className={`btn ${recommended ? 'btn--primary' : 'btn--secondary'}`} type="submit">Хочу спробувати</button>
            </form>
          )}
        </div>
      </div>
    </article>
  )
}

async function getFeed(params, includeSync = false) {
  const user = await requireUser()
  const tab = ['wish', 'match', 'available'].includes(params?.tab) ? params.tab : 'new'
  const filters = {
    roaster: params?.roaster ?? '',
    country: params?.country ?? '',
    process: params?.process ?? '',
  }

  const cutoff = newLotCutoff()
  const [catalogLots, wishedItems, latestSync, coffees, availableCount] = await Promise.all([
    prisma.externalLot.findMany({
      where: { isAvailable: true, ...(tab === 'available' ? {} : { firstSeenAt: { gte: cutoff } }) },
      orderBy: [{ firstSeenAt: 'desc' }, { id: 'asc' }],
    }),
    prisma.wishedLot.findMany({
      where: { userId: user.id },
      include: { lot: true },
      orderBy: [{ createdAt: 'desc' }, { lotId: 'asc' }],
    }),
    includeSync ? prisma.externalLot.aggregate({ _max: { lastSeenAt: true } }) : null,
    prisma.coffee.findMany({
      where: { userId: user.id },
      include: { roaster: true, ...COFFEE_PROCESSES_INCLUDE },
    }),
    includeSync && tab !== 'available' ? prisma.externalLot.count({ where: { isAvailable: true } }) : null,
  ])

  const recentLots = tab === 'available' ? catalogLots.filter((lot) => lot.firstSeenAt >= cutoff) : catalogLots
  const recentIds = new Set(recentLots.map((lot) => lot.id))
  const extraWishedLots = tab === 'wish' ? wishedItems.map(({ lot }) => lot).filter((lot) => !recentIds.has(lot.id)) : []
  const recommendations = recommendLots([...catalogLots, ...extraWishedLots], coffees)
  const matchedLots = sortByRecommendation(
    recentLots.filter((lot) => recommendations.get(lot.id)?.recommended),
    recommendations,
  )
  const allFilterLots = tab === 'wish' ? wishedItems.map((item) => item.lot) : tab === 'match' ? matchedLots : catalogLots
  const lots = tab === 'new' || tab === 'available'
    ? filterAndSortLots(allFilterLots, filters)
    : allFilterLots.filter((lot) => matchesFeedFilters(lot, filters))
  return { tab, filters, lots, allFilterLots, recentLots, matchedLots, wishedItems, latestSync, recommendations, availableCount: availableCount ?? catalogLots.length }
}

function renderLot(lot, wishedByLot, recommendations) {
  return <LotCard key={lot.id} lot={lot} isWished={wishedByLot.has(lot.id)}
    wishCreatedAt={wishedByLot.get(lot.id)} recommendation={recommendations.get(lot.id)} />
}

async function loadBatch(filters, offset) {
  'use server'
  if (!Number.isSafeInteger(offset) || offset < LOTS_PER_BATCH || offset % LOTS_PER_BATCH !== 0) throw new Error('Невірна порція')
  const { lots, wishedItems, recommendations } = await getFeed(filters)
  const wishedByLot = new Map(wishedItems.map(({ lotId, createdAt }) => [lotId, createdAt]))
  return {
    entries: lots.slice(offset, offset + LOTS_PER_BATCH).map((lot) => ({
      id: lot.id, card: renderLot(lot, wishedByLot, recommendations),
    })),
    hasMore: offset + LOTS_PER_BATCH < lots.length,
  }
}

export default async function NewLotsPage({ searchParams }) {
  const params = await searchParams
  const { tab, filters, lots, allFilterLots, recentLots, matchedLots, wishedItems, latestSync, recommendations, availableCount } = await getFeed(params, true)
  const requestedPage = Number(params?.page)
  const maxPage = Math.max(1, Math.ceil(lots.length / LOTS_PER_BATCH))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, maxPage) : 1
  const visibleLots = lots.slice(0, page * LOTS_PER_BATCH)
  const roasters = uniqueSorted(allFilterLots.map((lot) => lot.roasterName))
  const countries = uniqueSorted(allFilterLots.map((lot) => lot.originCountry))
  const processes = uniqueSorted(allFilterLots.flatMap((lot) => lot.processNames))
  const wishedByLot = new Map(wishedItems.map((item) => [item.lotId, item.createdAt]))
  // Кандидати для «Хоба» — рівно те, що зараз видно у «Новинках», лише потрібні поля.
  const hobaLots = tab === 'new'
    ? lots.map((lot) => ({
      id: lot.id,
      name: lot.name,
      roasterName: lot.roasterName,
      meta: lotMeta(lot),
      priceText: formatPrice(lot.price, lot.currency),
      productUrl: lot.productUrl,
      imageUrl: lot.imageUrl,
      marker: recommendations.get(lot.id)?.marker ?? null,
      isWished: wishedByLot.has(lot.id),
    }))
    : []

  return (
    <div className="new-lots-page">
      <header className="new-lots-head">
        <div>
          <p className="home-kicker">Свіжа кава · DAM Coffee, Foundation, Penyora, Three Mississippi, Mad Heads, 3 Champs</p>
          <h1>Нові <em>лоти</em></h1>
        </div>
        <p className="new-lots-updated">
          {latestSync._max.lastSeenAt ? `Перевірено ${formatDate(latestSync._max.lastSeenAt)}` : 'Очікуємо перше оновлення'}
          <small>Оновлення раз на два дні</small>
        </p>
      </header>

      <nav className="new-lots-tabs" aria-label="Розділи нових лотів">
        <Link href={filterHref('new')} className={tab === 'new' ? 'new-lots-tabs__active' : undefined}>
          Новинки <span>{recentLots.length}</span>
        </Link>
        <Link href={filterHref('available')} className={tab === 'available' ? 'new-lots-tabs__active' : undefined} aria-current={tab === 'available' ? 'page' : undefined}>
          Усі доступні <span>{availableCount}</span>
        </Link>
        <Link href={filterHref('match')} className={tab === 'match' ? 'new-lots-tabs__active' : undefined}>
          Для мене <span>{matchedLots.length}</span>
        </Link>
        <Link href={filterHref('wish')} className={tab === 'wish' ? 'new-lots-tabs__active' : undefined}>
          <span className="feed-wish-full">Хочу спробувати</span><span className="feed-wish-short" aria-hidden="true">Збережені</span> <span>{wishedItems.length}</span>
        </Link>
      </nav>

      <FeedControls filterCount={Object.values(filters).filter(Boolean).length} legend={
      <ul className="new-lots-legend" aria-label="Що означають емодзі на пачках">
        {LEGEND.map(([emoji, label]) => (
          <li key={emoji}><span aria-hidden="true">{emoji}</span> {label}</li>
        ))}
      </ul>
      } filters={
      <form className="new-lots-filters card" action="/new-lots">
        {tab !== 'new' && <input type="hidden" name="tab" value={tab} />}
        <label className="field">
          <span>Обсмажчик</span>
          <select name="roaster" defaultValue={filters.roaster}>
            <option value="">Усі</option>
            {roasters.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Країна</span>
          <select name="country" defaultValue={filters.country}>
            <option value="">Усі</option>
            {countries.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Обробка</span>
          <select name="process" defaultValue={filters.process}>
            <option value="">Усі</option>
            {processes.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <button className="btn btn--primary" type="submit">Застосувати</button>
        <Link className="btn btn--ghost" href={filterHref(tab)}>Скинути</Link>
      </form>
      } />

      {hobaLots.length > 0 && <HobaPicker lots={hobaLots} />}

      {lots.length > 0 ? (
        <LoadMoreLots
          key={JSON.stringify([tab, filters, page, visibleLots.map(({ id }) => id), wishedItems.map(({ lotId }) => lotId)])}
          initialEntries={visibleLots.map((lot) => ({ id: lot.id, card: renderLot(lot, wishedByLot, recommendations) }))}
          initialOffset={page * LOTS_PER_BATCH}
          hasMore={page < maxPage}
          batchSize={LOTS_PER_BATCH}
          loadBatch={loadBatch.bind(null, { tab, ...filters })}
        />
      ) : (
        <div className="card new-lots-empty">
          <h2>{tab === 'wish' ? 'Список поки порожній' : tab === 'match' ? 'Поки нічого під твій смак' : 'Лотів за цими фільтрами немає'}</h2>
          <p>
            {tab === 'wish'
              ? 'Збережи цікаві лоти у вкладці «Новинки».'
              : tab === 'match'
                ? 'Рекомендації рахуються з твоїх оцінок за країною, обробкою й обсмажчиком. Що більше оцінених кав, то точніше.'
                : 'Спробуй скинути фільтри або зазирни після наступного оновлення.'}
          </p>
          {tab === 'wish' && <Link className="btn btn--primary" href="/new-lots">Переглянути новинки</Link>}
        </div>
      )}
    </div>
  )
}
