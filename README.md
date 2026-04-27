# TaxiBuddy

TaxiBuddy is a first-pass ride comparison app concept. Type a destination, compare mocked Bolt and Uber estimates, and open the cheapest provider's booking link.

## Run

Open `index.html` in a browser.

For phone location testing, run a local server and open the localhost URL:

```powershell
python -m http.server 8080
```

Then visit `http://localhost:8080`.

## Integration Notes

The current app uses deterministic local fare estimates so the product can be tested without real provider credentials.

Pickup and destination search use the no-key Photon geocoder with OpenStreetMap Nominatim as a fallback. For production, use a paid geocoding/search provider or your own backend proxy so you can handle API keys, rate limits, retries, and provider terms correctly.

Real production booking needs:

- Approved API or partner access from Uber and Bolt.
- A backend service to store provider credentials safely.
- Location permissions and geocoding for pickup and destination addresses.
- Provider quote adapters that normalize price, ETA, vehicle type, currency, and availability.
- A booking handoff or order endpoint that follows each provider's terms.

The code is structured so `providers` in `app.js` can be replaced with real adapter calls later.

## Provider Reality Check

- Uber has developer ride APIs for estimates and ride requests, but production access requires approval. Uber's public documentation also warns that competitive third-party price comparison can violate their API terms.
- Bolt does not appear to offer a public consumer ride-price API. You will likely need a Bolt business or partner agreement for live pricing or booking, otherwise use a deep link handoff into the Bolt app.
