'use client';

import {useEffect, useMemo, useRef, useState} from 'react';
import Link from 'next/link';
import ListingCard from '@/components/ListingCard';
import {ROUTES} from '@/lib/routes';
import {formatLabel} from '@/lib/format';
import styles from './search.module.css';

const CATEGORIES = ['electronics', 'furniture', 'textbooks', 'clothing', 'tickets', 'sports', 'home', 'other'];
const CONDITIONS = ['new', 'like-new', 'good', 'fair', 'poor'];
const SALE_TYPES = ['offer', 'auction'];
const SORTS = [
  {value: 'relevance', label: 'Relevance'},
  {value: 'recency', label: 'Newest first'},
  {value: 'distance', label: 'Closest to me'}
];

const DEBOUNCE_MS = 400;

function parseFilters(query) {
  const params = new URLSearchParams(query);
  return {
    q: params.get('q') ?? '',
    category: params.get('category') ?? '',
    condition: params.get('condition') ?? '',
    saleType: params.get('saleType') ?? '',
    minPrice: params.get('minPrice') ?? '',
    maxPrice: params.get('maxPrice') ?? '',
    zip: params.get('zip') ?? '',
    sort: params.get('sort') ?? 'relevance',
    page: Number(params.get('page')) || 1
  };
}

function buildParams(filters) {
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.category) params.set('category', filters.category);
  if (filters.condition) params.set('condition', filters.condition);
  if (filters.saleType) params.set('saleType', filters.saleType);
  if (filters.minPrice) params.set('minPrice', filters.minPrice);
  if (filters.maxPrice) params.set('maxPrice', filters.maxPrice);
  if (filters.zip.length === 5) params.set('zip', filters.zip);
  if (filters.sort && filters.sort !== 'relevance') params.set('sort', filters.sort);
  if (filters.page > 1) params.set('page', String(filters.page));
  return params;
}

const hasActiveFilters = (filters) =>
  Boolean(filters.category || filters.condition || filters.saleType || filters.minPrice || filters.maxPrice || filters.zip);

export default function SearchResults({initialResults, initialError, initialQuery}) {
  const [filters, setFilters] = useState(() => parseFilters(initialQuery));
  const [results, setResults] = useState(initialResults);
  const [error, setError] = useState(initialError);
  const [loading, setLoading] = useState(false);
  const [now] = useState(() => new Date());
  const skipNextFetch = useRef(true);
  const requestId = useRef(0);

  useEffect(() => {
    if (skipNextFetch.current) {
      skipNextFetch.current = false;
      return undefined;
    }

    const params = buildParams(filters);
    const id = ++requestId.current;
    const controller = new AbortController();
    const query = params.toString();

    window.history.replaceState(null, '', query ? `${ROUTES.search}?${query}` : ROUTES.search);

    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/search/results${query ? `?${query}` : ''}`, {signal: controller.signal});
        const data = await response.json();
        if (requestId.current !== id) return;
        if (!response.ok) {
          setError(data.error ?? 'Search is unavailable right now.');
        } else {
          setError(null);
          setResults(data);
        }
      } catch (fetchError) {
        if (fetchError.name !== 'AbortError' && requestId.current === id) {
          setError('Search is unavailable right now.');
        }
      } finally {
        if (requestId.current === id) setLoading(false);
      }
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [filters]);

  const updateFilter = (changes) => setFilters((current) => ({...current, ...changes, page: 1}));

  const goToPage = (page) => {
    setFilters((current) => ({...current, page}));
    window.scrollTo({top: 0, behavior: 'smooth'});
  };

  const clearFilters = () =>
    setFilters((current) => ({
      q: current.q,
      category: '',
      condition: '',
      saleType: '',
      minPrice: '',
      maxPrice: '',
      zip: '',
      sort: 'relevance',
      page: 1
    }));

  const totalPages = Math.max(1, Math.ceil(results.total / results.limit));
  const showingFilters = hasActiveFilters(filters);

  return (
    <div className={styles.layout}>
      <aside className={styles.filters} aria-label='Filter results'>
        <div className={styles.filterHead}>
          <h2>Filters</h2>
          {showingFilters && (
            <button type='button' className={styles.clear} onClick={clearFilters}>
              Clear
            </button>
          )}
        </div>

        <label className={styles.field}>
          <span>Category</span>
          <select value={filters.category} onChange={(event) => updateFilter({category: event.target.value})}>
            <option value=''>All categories</option>
            {CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {formatLabel(category)}
              </option>
            ))}
          </select>
        </label>

        <label className={styles.field}>
          <span>Condition</span>
          <select value={filters.condition} onChange={(event) => updateFilter({condition: event.target.value})}>
            <option value=''>Any condition</option>
            {CONDITIONS.map((condition) => (
              <option key={condition} value={condition}>
                {formatLabel(condition)}
              </option>
            ))}
          </select>
        </label>

        <label className={styles.field}>
          <span>Sale type</span>
          <select value={filters.saleType} onChange={(event) => updateFilter({saleType: event.target.value})}>
            <option value=''>Offers and auctions</option>
            {SALE_TYPES.map((saleType) => (
              <option key={saleType} value={saleType}>
                {formatLabel(saleType)}
              </option>
            ))}
          </select>
        </label>

        <div className={styles.field}>
          <span>Price range</span>
          <div className={styles.priceRow}>
            <label className='sr-only' htmlFor='min-price'>
              Minimum price
            </label>
            <input
              id='min-price'
              type='number'
              min='0'
              step='0.01'
              inputMode='decimal'
              placeholder='Min'
              value={filters.minPrice}
              onChange={(event) => updateFilter({minPrice: event.target.value})}
            />
            <span aria-hidden='true'>–</span>
            <label className='sr-only' htmlFor='max-price'>
              Maximum price
            </label>
            <input
              id='max-price'
              type='number'
              min='0'
              step='0.01'
              inputMode='decimal'
              placeholder='Max'
              value={filters.maxPrice}
              onChange={(event) => updateFilter({maxPrice: event.target.value})}
            />
          </div>
        </div>

        <label className={styles.field}>
          <span>Distance from ZIP</span>
          <input
            type='text'
            inputMode='numeric'
            pattern='\d{5}'
            maxLength={5}
            placeholder='e.g. 07030'
            value={filters.zip}
            onChange={(event) => {
              const zip = event.target.value.replace(/\D/g, '').slice(0, 5);
              const sort = filters.sort === 'distance' && zip.length < 5 ? 'relevance' : filters.sort;
              updateFilter({zip, sort});
            }}
          />
        </label>

        <label className={styles.field}>
          <span>Sort by</span>
          <select value={filters.sort} onChange={(event) => updateFilter({sort: event.target.value})}>
            {SORTS.map((sort) => (
              <option key={sort.value} value={sort.value} disabled={sort.value === 'distance' && filters.zip.length < 5}>
                {sort.label}
              </option>
            ))}
          </select>
        </label>
      </aside>

      <div className={styles.resultsArea} aria-live='polite' aria-busy={loading}>
        {error && (
          <div className={styles.notice} role='alert'>
            <p>{error}</p>
            <button type='button' className='btn btn-quiet' onClick={() => setFilters((current) => ({...current}))}>
              Try again
            </button>
          </div>
        )}

        {!error && results.listings.length === 0 && (
          <div className={styles.notice}>
            <p>No listings match these filters.</p>
            {showingFilters ? (
              <button type='button' className='btn btn-quiet' onClick={clearFilters}>
                Clear filters
              </button>
            ) : (
              <Link href={ROUTES.home} className='btn btn-quiet'>
                Browse everything
              </Link>
            )}
          </div>
        )}

        {!error && results.listings.length > 0 && (
          <>
            <p className={styles.count}>
              {results.total} {results.total === 1 ? 'listing' : 'listings'}
            </p>
            <ul className={styles.grid}>
              {results.listings.map((listing, index) => (
                <li key={listing.id}>
                  <ListingCard listing={listing} now={now} priority={index < 4} />
                </li>
              ))}
            </ul>

            {totalPages > 1 && (
              <nav className={styles.pagination} aria-label='Search results pages'>
                <button type='button' className='btn btn-quiet' disabled={filters.page <= 1} onClick={() => goToPage(filters.page - 1)}>
                  Previous
                </button>
                <span>
                  Page {filters.page} of {totalPages}
                </span>
                <button
                  type='button'
                  className='btn btn-quiet'
                  disabled={filters.page >= totalPages}
                  onClick={() => goToPage(filters.page + 1)}
                >
                  Next
                </button>
              </nav>
            )}
          </>
        )}
      </div>
    </div>
  );
}
