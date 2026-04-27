const providers = [
  {
    id: "bolt",
    name: "Bolt",
    logo: "B",
    minutesBase: 4,
    surge: 0.96,
    deepLink: ({ destination }) =>
      `https://bolt.eu/en/app/?destination=${encodeURIComponent(destination)}`,
  },
  {
    id: "uber",
    name: "Uber",
    logo: "U",
    minutesBase: 5,
    surge: 1.04,
    deepLink: ({ pickup, destination, pickupPlace, destinationPlace }) => {
      const params = new URLSearchParams({
        action: "setPickup",
        "pickup[formatted_address]": pickup,
        "dropoff[formatted_address]": destination,
      });

      if (pickupPlace) {
        params.set("pickup[latitude]", pickupPlace.latitude);
        params.set("pickup[longitude]", pickupPlace.longitude);
      }

      if (destinationPlace) {
        params.set("dropoff[latitude]", destinationPlace.latitude);
        params.set("dropoff[longitude]", destinationPlace.longitude);
      }

      return `https://m.uber.com/ul/?${params}`;
    },
  },
];

const form = document.querySelector("#ride-form");
const pickupInput = document.querySelector("#pickup-input");
const destinationInput = document.querySelector("#destination-input");
const pickupSuggestions = document.querySelector("#pickup-suggestions");
const destinationSuggestions = document.querySelector("#destination-suggestions");
const providerList = document.querySelector("#provider-list");
const bestTitle = document.querySelector("#best-title");
const bestPrice = document.querySelector("#best-price");
const orderButton = document.querySelector("#order-button");
const integrationNote = document.querySelector("#integration-note");
const locationButton = document.querySelector("#location-button");
const locationStatus = document.querySelector("#location-status");

let cheapestProvider = null;
let pickupPlace = null;
let destinationPlace = null;
const searchControllers = new Map();

function destinationSeed(destination) {
  return destination
    .toLowerCase()
    .split("")
    .reduce((sum, char) => sum + char.charCodeAt(0), 0);
}

function calculateDistanceKm(start, end, fallbackSeed) {
  if (!start || !end) {
    return 2.2 + (fallbackSeed % 92) / 10;
  }

  const earthRadiusKm = 6371;
  const latDelta = ((end.latitude - start.latitude) * Math.PI) / 180;
  const lonDelta = ((end.longitude - start.longitude) * Math.PI) / 180;
  const startLat = (start.latitude * Math.PI) / 180;
  const endLat = (end.latitude * Math.PI) / 180;
  const a =
    Math.sin(latDelta / 2) * Math.sin(latDelta / 2) +
    Math.cos(startLat) *
      Math.cos(endLat) *
      Math.sin(lonDelta / 2) *
      Math.sin(lonDelta / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.max(1.2, earthRadiusKm * c * 1.25);
}

function estimateRide(provider, pickup, destination) {
  const pickupSeed = pickupPlace ? `${pickupPlace.latitude},${pickupPlace.longitude}` : pickup;
  const destinationSeedValue = destinationPlace
    ? `${destinationPlace.latitude},${destinationPlace.longitude}`
    : destination;
  const seed = destinationSeed(`${pickupSeed}-${destinationSeedValue}-${provider.id}`);
  const distanceKm = calculateDistanceKm(pickupPlace, destinationPlace, seed);
  const trafficMultiplier = 1 + ((seed % 7) * 0.035);
  const providerBase = provider.id === "bolt" ? 2.1 : 2.4;
  const perKm = provider.id === "bolt" ? 1.12 : 1.04;
  const price = (providerBase + distanceKm * perKm * trafficMultiplier) * provider.surge;
  const etaMinutes = provider.minutesBase + (seed % 6);

  return {
    ...provider,
    distanceKm,
    etaMinutes,
    price: Math.max(price, 4.5),
  };
}

function getPlaceTitle(place) {
  return place.name || place.address?.road || place.address?.city || place.display_name;
}

function normalizePlace(place) {
  return {
    id: place.place_id,
    title: getPlaceTitle(place),
    label: place.display_name,
    latitude: Number(place.lat),
    longitude: Number(place.lon),
  };
}

function normalizePhotonFeature(feature) {
  const properties = feature.properties || {};
  const parts = [
    properties.name,
    properties.street,
    properties.housenumber,
    properties.city,
    properties.country,
  ].filter(Boolean);
  const [longitude, latitude] = feature.geometry?.coordinates || [];
  const label = parts.join(", ");

  return {
    id: properties.osm_id || label,
    title: properties.name || properties.street || properties.city || label,
    label,
    latitude: Number(latitude),
    longitude: Number(longitude),
  };
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function setSuggestionState(container, message) {
  container.innerHTML = `<div class="empty-state">${message}</div>`;
  container.classList.add("visible");
}

function hideSuggestions(container) {
  container.classList.remove("visible");
  container.innerHTML = "";
}

function renderSuggestions(container, places, onSelect) {
  if (!places.length) {
    setSuggestionState(container, "No matching locations found.");
    return;
  }

  container.innerHTML = places
    .map(
      (place, index) => `
        <button class="suggestion-button" type="button" data-index="${index}">
          <span class="suggestion-title">${escapeHtml(place.title)}</span>
          <span class="suggestion-meta">${escapeHtml(place.label)}</span>
        </button>
      `,
    )
    .join("");
  container.classList.add("visible");

  container.querySelectorAll(".suggestion-button").forEach((button) => {
    button.addEventListener("click", () => onSelect(places[Number(button.dataset.index)]));
  });
}

function debounce(callback, delay = 350) {
  let timeoutId;

  return (...args) => {
    window.clearTimeout(timeoutId);
    timeoutId = window.setTimeout(() => callback(...args), delay);
  };
}

async function searchPlaces(query, type) {
  if (query.length < 3 || query.toLowerCase() === "current location") {
    return [];
  }

  searchControllers.get(type)?.abort();
  const controller = new AbortController();
  searchControllers.set(type, controller);

  const places = await searchPhoton(query, controller.signal).catch(() =>
    searchNominatim(query, controller.signal),
  );

  return places.filter(
    (place) => Number.isFinite(place.latitude) && Number.isFinite(place.longitude),
  );
}

async function searchNominatim(query, signal) {
  const params = new URLSearchParams({
    q: query,
    format: "jsonv2",
    addressdetails: "1",
    limit: "5",
  });

  const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    signal,
  });

  if (!response.ok) {
    throw new Error("Location search failed");
  }

  const places = await response.json();
  return places.map(normalizePlace);
}

async function searchPhoton(query, signal) {
  const params = new URLSearchParams({
    q: query,
    limit: "5",
    lang: "en",
  });

  const response = await fetch(`https://photon.komoot.io/api/?${params}`, {
    signal,
  });

  if (!response.ok) {
    throw new Error("Location search failed");
  }

  const data = await response.json();
  return (data.features || []).map(normalizePhotonFeature);
}

async function resolveTypedPlace(input, currentPlace, type) {
  const query = input.value.trim();

  if (currentPlace || query.length < 3 || query.toLowerCase().startsWith("phone location")) {
    return currentPlace;
  }

  const places = await searchPlaces(query, type);
  return places[0] || null;
}

function setupPlaceSearch({ input, suggestions, type, onSelect }) {
  const runSearch = debounce(async () => {
    const query = input.value.trim();

    if (query.length < 3) {
      hideSuggestions(suggestions);
      return;
    }

    setSuggestionState(suggestions, "Searching locations...");

    try {
      const places = await searchPlaces(query, type);
      renderSuggestions(suggestions, places, (place) => {
        input.value = place.label;
        onSelect(place);
        hideSuggestions(suggestions);
      });
    } catch (error) {
      if (error.name === "AbortError") {
        return;
      }

      setSuggestionState(
        suggestions,
        "Location search is unavailable right now. You can still type the address and compare.",
      );
    }
  });

  input.addEventListener("input", () => {
    onSelect(null);
    runSearch();
  });
}

function setLocationStatus(message) {
  locationStatus.textContent = message;
}

function usePhoneLocation() {
  if (!("geolocation" in navigator)) {
    setLocationStatus("This browser does not support phone location.");
    return;
  }

  locationButton.disabled = true;
  locationButton.textContent = "Getting location...";
  setLocationStatus("Allow location permission when your phone asks.");

  navigator.geolocation.getCurrentPosition(
    (position) => {
      pickupPlace = {
        id: "browser-geolocation",
        title: "Phone location",
        label: "Phone location",
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      };

      pickupInput.value = `Phone location (${pickupPlace.latitude.toFixed(
        4,
      )}, ${pickupPlace.longitude.toFixed(4)})`;
      setLocationStatus(
        `Location ready. Accuracy is about ${Math.round(position.coords.accuracy)} m.`,
      );
      locationButton.textContent = "Refresh phone location";
      locationButton.disabled = false;
    },
    (error) => {
      const messages = {
        1: "Location permission was denied. Enable it in browser settings to use GPS pickup.",
        2: "Your phone could not find its current location.",
        3: "Getting location took too long. Try again outside or with GPS enabled.",
      };

      setLocationStatus(messages[error.code] || "Could not get phone location.");
      locationButton.textContent = "Use phone location";
      locationButton.disabled = false;
    },
    {
      enableHighAccuracy: true,
      maximumAge: 30000,
      timeout: 12000,
    },
  );
}

function formatMoney(amount) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "EUR",
  }).format(amount);
}

function renderProviders(results) {
  const cheapest = results[0];

  providerList.innerHTML = results
    .map(
      (provider) => `
        <article class="provider-card ${provider.id === cheapest.id ? "cheapest" : ""}">
          <div>
            <div class="provider-name">
              <span class="provider-logo">${provider.logo}</span>
              <span>${provider.name}</span>
            </div>
            <div class="provider-meta">
              ${provider.etaMinutes} min away - ${provider.distanceKm.toFixed(1)} km estimate
            </div>
            ${provider.id === cheapest.id ? '<span class="provider-badge">Cheapest now</span>' : ""}
          </div>
          <div class="provider-price">${formatMoney(provider.price)}</div>
        </article>
      `,
    )
    .join("");
}

async function compareRides(event) {
  event.preventDefault();

  const pickup = pickupInput.value.trim() || "Current location";
  const destination = destinationInput.value.trim();

  if (!destination) {
    return;
  }

  const submitButton = form.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  submitButton.textContent = "Finding route...";

  try {
    pickupPlace = await resolveTypedPlace(pickupInput, pickupPlace, "pickup");
    destinationPlace = await resolveTypedPlace(
      destinationInput,
      destinationPlace,
      "destination",
    );
  } catch (error) {
    integrationNote.textContent =
      "Location search is unavailable, so TaxiBuddy is comparing with a text-based estimate.";
  }

  const results = providers
    .map((provider) => estimateRide(provider, pickup, destination))
    .sort((a, b) => a.price - b.price);

  cheapestProvider = results[0];
  bestTitle.textContent = cheapestProvider.name;
  bestPrice.textContent = formatMoney(cheapestProvider.price);
  orderButton.disabled = false;
  orderButton.textContent = `Order with ${cheapestProvider.name}`;
  integrationNote.textContent = destinationPlace
    ? `${cheapestProvider.name} is currently cheapest for ${destinationPlace.title}. Final provider price may change at checkout.`
    : `${cheapestProvider.name} is currently cheapest for ${destination}. Pick a search result for better distance accuracy.`;

  renderProviders(results);

  submitButton.disabled = false;
  submitButton.textContent = "Compare prices";
}

function orderCheapestRide() {
  if (!cheapestProvider) {
    return;
  }

  const destination = destinationInput.value.trim();
  const pickup = pickupInput.value.trim() || "Current location";
  window.open(
    cheapestProvider.deepLink({
      pickup,
      destination,
      pickupPlace,
      destinationPlace,
    }),
    "_blank",
    "noopener,noreferrer",
  );
}

setupPlaceSearch({
  input: pickupInput,
  suggestions: pickupSuggestions,
  type: "pickup",
  onSelect: (place) => {
    pickupPlace = place;
  },
});

setupPlaceSearch({
  input: destinationInput,
  suggestions: destinationSuggestions,
  type: "destination",
  onSelect: (place) => {
    destinationPlace = place;
  },
});

form.addEventListener("submit", compareRides);
orderButton.addEventListener("click", orderCheapestRide);
locationButton.addEventListener("click", usePhoneLocation);
