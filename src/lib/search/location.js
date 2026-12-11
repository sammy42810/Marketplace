import zipcodes from 'zipcodes';

export function getCoordinates(zip) {
  if (typeof zip !== 'string' || !/^\d{5}$/.test(zip)) {
    return null;
  }

  const result = zipcodes.lookup(zip);

  if (!result || !Number.isFinite(result.longitude) ||
      !Number.isFinite(result.latitude)) {
    return null;
  }

  return [result.longitude, result.latitude];
}