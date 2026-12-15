/**
 * Reference geography for Kenya.
 * NOTE: the boundary is a generalised outline (≈1:110m) and the county list uses
 * approximate centroids. Replace with authoritative boundaries from the datahub
 * reference layer once the database is connected.
 */

/** [lon, lat] ring, generalised Kenya national boundary */
export const KENYA_OUTLINE: [number, number][] = [
  [40.993, -0.858], [41.585, -1.683], [40.885, -2.083], [40.638, -2.5], [40.263, -2.573],
  [40.121, -3.278], [39.8, -3.681], [39.605, -4.347], [39.202, -4.677], [37.767, -3.677],
  [37.699, -3.097], [34.073, -1.06], [33.904, -0.95], [33.894, 0.11], [34.18, 0.515],
  [34.672, 1.177], [35.036, 1.906], [34.596, 3.054], [34.479, 3.556], [34.005, 4.25],
  [34.62, 4.847], [35.298, 5.506], [35.817, 5.338], [35.817, 4.777], [36.159, 4.448],
  [36.855, 4.448], [38.121, 3.599], [38.437, 3.589], [38.671, 3.616], [38.893, 3.501],
  [39.559, 3.422], [39.855, 3.839], [40.768, 4.257], [41.172, 3.919], [41.855, 3.919],
  [40.981, 2.785], [40.993, -0.858],
];

export const KENYA_BBOX = { west: 33.89, east: 41.9, south: -4.68, north: 5.51 };
export const KENYA_CENTER: [number, number] = [0.3, 37.9]; // [lat, lon] for Leaflet

export interface County {
  code: number;
  name: string;
  lon: number;
  lat: number;
}

export const COUNTIES: County[] = [
  { code: 1, name: 'Mombasa', lon: 39.66, lat: -4.04 },
  { code: 2, name: 'Kwale', lon: 39.1, lat: -4.18 },
  { code: 3, name: 'Kilifi', lon: 39.6, lat: -3.3 },
  { code: 4, name: 'Tana River', lon: 39.8, lat: -1.6 },
  { code: 5, name: 'Lamu', lon: 40.7, lat: -2.1 },
  { code: 6, name: 'Taita-Taveta', lon: 38.4, lat: -3.4 },
  { code: 7, name: 'Garissa', lon: 40.1, lat: -0.5 },
  { code: 8, name: 'Wajir', lon: 40.0, lat: 1.7 },
  { code: 9, name: 'Mandera', lon: 40.9, lat: 3.4 },
  { code: 10, name: 'Marsabit', lon: 37.6, lat: 2.9 },
  { code: 11, name: 'Isiolo', lon: 38.5, lat: 0.9 },
  { code: 12, name: 'Meru', lon: 37.8, lat: 0.2 },
  { code: 13, name: 'Tharaka-Nithi', lon: 37.9, lat: -0.3 },
  { code: 14, name: 'Embu', lon: 37.6, lat: -0.6 },
  { code: 15, name: 'Kitui', lon: 38.3, lat: -1.4 },
  { code: 16, name: 'Machakos', lon: 37.4, lat: -1.3 },
  { code: 17, name: 'Makueni', lon: 37.7, lat: -2.2 },
  { code: 18, name: 'Nyandarua', lon: 36.5, lat: -0.4 },
  { code: 19, name: 'Nyeri', lon: 36.95, lat: -0.42 },
  { code: 20, name: 'Kirinyaga', lon: 37.3, lat: -0.5 },
  { code: 21, name: "Murang'a", lon: 37.0, lat: -0.8 },
  { code: 22, name: 'Kiambu', lon: 36.8, lat: -1.03 },
  { code: 23, name: 'Turkana', lon: 35.6, lat: 3.3 },
  { code: 24, name: 'West Pokot', lon: 35.3, lat: 1.6 },
  { code: 25, name: 'Samburu', lon: 37.0, lat: 1.3 },
  { code: 26, name: 'Trans Nzoia', lon: 35.0, lat: 1.05 },
  { code: 27, name: 'Uasin Gishu', lon: 35.3, lat: 0.5 },
  { code: 28, name: 'Elgeyo-Marakwet', lon: 35.5, lat: 0.8 },
  { code: 29, name: 'Nandi', lon: 35.1, lat: 0.2 },
  { code: 30, name: 'Baringo', lon: 35.9, lat: 0.7 },
  { code: 31, name: 'Laikipia', lon: 36.8, lat: 0.3 },
  { code: 32, name: 'Nakuru', lon: 36.1, lat: -0.4 },
  { code: 33, name: 'Narok', lon: 35.8, lat: -1.3 },
  { code: 34, name: 'Kajiado', lon: 36.8, lat: -2.1 },
  { code: 35, name: 'Kericho', lon: 35.3, lat: -0.37 },
  { code: 36, name: 'Bomet', lon: 35.3, lat: -0.8 },
  { code: 37, name: 'Kakamega', lon: 34.8, lat: 0.3 },
  { code: 38, name: 'Vihiga', lon: 34.7, lat: 0.08 },
  { code: 39, name: 'Bungoma', lon: 34.6, lat: 0.7 },
  { code: 40, name: 'Busia', lon: 34.2, lat: 0.4 },
  { code: 41, name: 'Siaya', lon: 34.3, lat: 0.06 },
  { code: 42, name: 'Kisumu', lon: 34.8, lat: -0.1 },
  { code: 43, name: 'Homa Bay', lon: 34.5, lat: -0.6 },
  { code: 44, name: 'Migori', lon: 34.4, lat: -1.0 },
  { code: 45, name: 'Kisii', lon: 34.78, lat: -0.68 },
  { code: 46, name: 'Nyamira', lon: 34.93, lat: -0.57 },
  { code: 47, name: 'Nairobi', lon: 36.82, lat: -1.29 },
];
