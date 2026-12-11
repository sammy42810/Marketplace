import {HttpError} from '../server/auth.js';
import {LISTINGS_INDEX} from './mapping.js';
import {getCoordinates} from './location.js';

const CATEGORIES = [
  'electronics', 'furniture', 'textbooks', 'clothing',
  'tickets', 'sports', 'home', 'other'
];

const CONDITIONS = ['new', 'like-new', 'good', 'fair', 'poor'];
const SALE_TYPES = ['offer', 'auction'];
const SORTS = ['relevance', 'recency', 'distance'];

function validateOption(value, allowed, label) {
  if (value !== null && !allowed.includes(value)) {
    throw new HttpError(400, `Invalid ${label}.`);
  }

  return value;
}

function validatePrice(value, label) {
  if (value === null) return null;

  const price = Number(value);

  if (!value.trim() || !Number.isFinite(price) ||
      price < 0 || price > 1000000000) {
    throw new HttpError(400, `Invalid ${label}.`);
  }

  return price;
}

function validateInteger(value, fallback, max, label) {
  if (value === null) return fallback;

  const number = Number(value);

  if (!/^\d+$/.test(value) || !Number.isInteger(number) ||
      number < 1 || number > max) {
    throw new HttpError(400, `Invalid ${label}.`);
  }

  return number;
}

export async function searchListings(params) {
  const allowedParams = [
    'q', 'category', 'condition', 'saleType',
    'minPrice', 'maxPrice', 'sort', 'page', 'limit', 'zip'
  ];

  for (const key of params.keys()) {
    if (!allowedParams.includes(key) ||
        params.getAll(key).length > 1) {
      throw new HttpError(400, `Invalid query parameter: ${key}.`);
    }
  }

  const query = (params.get('q') ?? '').trim();

  if (query.length > 100) {
    throw new HttpError(400, 'Search text must be 100 characters or fewer.');
  }

  const category = validateOption(
    params.get('category'), CATEGORIES, 'category'
  );

  const condition = validateOption(
    params.get('condition'), CONDITIONS, 'condition'
  );

  const saleType = validateOption(
    params.get('saleType'), SALE_TYPES, 'sale type'
  );

  const sort = validateOption(
    params.get('sort') ?? 'relevance', SORTS, 'sort'
  );

  const zip = params.get('zip');
  const coordinates = zip !== null ? getCoordinates(zip) : null;

  if (zip !== null && !coordinates) {
    throw new HttpError(400, 'Invalid ZIP code.');
  }

  if (sort === 'distance' && !coordinates) {
    throw new HttpError(400, 'ZIP code is required for distance sorting.');
  }

  const minPrice = validatePrice(
    params.get('minPrice'), 'minimum price'
  );

  const maxPrice = validatePrice(
    params.get('maxPrice'), 'maximum price'
  );

  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    throw new HttpError(400, 'Minimum price cannot exceed maximum price.');
  }

  const page = validateInteger(params.get('page'), 1, 10000, 'page');
  const limit = validateInteger(params.get('limit'), 24, 50, 'limit');
  const from = (page - 1) * limit;

  if (from + limit > 10000) {
    throw new HttpError(400, 'Pagination exceeds the search limit.');
  }

  const filters = [{term: {status: 'active'}}];

  if (category) filters.push({term: {category}});
  if (condition) filters.push({term: {condition}});
  if (saleType) filters.push({term: {saleType}});

  if (minPrice !== null || maxPrice !== null) {
    const range = {};

    if (minPrice !== null) range.gte = minPrice;
    if (maxPrice !== null) range.lte = maxPrice;

    filters.push({range: {price: range}});
  }

  const must = query
    ? [{
        multi_match: {
          query,
          fields: ['title^2', 'description'],
          fuzziness: 'AUTO'
        }
      }]
    : [{match_all: {}}];

  let sorting;

  if (sort === 'distance') {
    sorting = [
      {
        _geo_distance: {
          location: coordinates,
          order: 'asc',
          unit: 'mi'
        }
      },
      {createdAt: 'desc'}
    ];
  } else if (sort === 'recency') {
    sorting = [{createdAt: 'desc'}];
  } else {
    sorting = [{_score: 'desc'}, {createdAt: 'desc'}];
  }

  const url = `${process.env.ELASTICSEARCH_URL?.replace(/\/$/, '')}/${LISTINGS_INDEX}/_search`;

  let response;

  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        from,
        size: limit,
        track_total_hits: true,
        query: {
          bool: {
            must,
            filter: filters
          }
        },
        sort: sorting
      })
    });
  } catch (error) {
    console.error('Elasticsearch is unreachable:', error.message);
    throw new HttpError(503, 'Search is unavailable right now.');
  }

  if (!response.ok) {
    console.error('Elasticsearch search failed:', await response.text());
    throw new HttpError(503, 'Search is unavailable right now.');
  }

  const {hits} = await response.json();

  return {
    listings: hits.hits.map(hit => ({
      _id: hit._id,
      ...hit._source
    })),
    page,
    limit,
    total: hits.total.value
  };
}