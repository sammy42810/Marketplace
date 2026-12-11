import {HttpError} from '@/lib/server/auth';
import {searchListingsForPage} from '@/lib/server/searchResults';
import SearchResults from './SearchResults';
import styles from './search.module.css';

export const dynamic = 'force-dynamic';

function toSearchParams(raw) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    for (const entry of Array.isArray(value) ? value : [value]) {
      params.append(key, entry);
    }
  }
  return params;
}

async function loadResults(rawParams) {
  try {
    const results = await searchListingsForPage(toSearchParams(rawParams));
    return {results, error: null};
  } catch (error) {
    const message = error instanceof HttpError ? error.message : 'Search is unavailable right now.';
    return {results: {listings: [], page: 1, limit: 24, total: 0}, error: message};
  }
}

export default async function SearchPage({searchParams}) {
  const rawParams = await searchParams;
  const {results, error} = await loadResults(rawParams);

  return (
    <>
      <div className={styles.intro}>
        <h1>Search listings</h1>
      </div>
      <SearchResults initialResults={results} initialError={error} initialQuery={toSearchParams(rawParams).toString()} />
    </>
  );
}
