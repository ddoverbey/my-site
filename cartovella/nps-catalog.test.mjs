import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as d3Geo from 'd3-geo';
import catalog from './nps-catalog.js';
import ecoregions from './ecoregions.js';
import internationalCatalog from './international-parks.js';
import coordinateLookups from './coordinate-lookups.js';
import travelLedger from './travel-ledger.js';
import characterCreator from './character-creator.js';
import nationalParksScratch from './national-parks-scratch.js';
import { collectParks } from './import-nps.mjs';
import { feature as decodeTopology } from 'topojson-client';
const worldwide = JSON.parse(await readFile(new URL('./worldwide-national-parks.json', import.meta.url), 'utf8'));
const wikidata = JSON.parse(await readFile(new URL('./wikidata-national-parks-query.json', import.meta.url), 'utf8'));
const internationalParks = internationalCatalog.combineParks(worldwide, wikidata).parks;
const publicTripSharingSql = await readFile(new URL('./public-trip-sharing.sql', import.meta.url), 'utf8');
const loadingDogSprite = await readFile(new URL(
  './assets/Loading%20Animations/Topdown%20-%20Pet%20-%20Dog/Root_Idle.png', import.meta.url
));
const faviconPng = await readFile(new URL('./assets/logos/simplified-cartovella-favicon.png', import.meta.url));

const records = Array.from({ length: 405 }, (_, index) => ({
  id: `official-${index}`, parkCode: index.toString(36).padStart(4, '0'),
  fullName: `Official unit ${index}`, designation: index % 2 ? 'National Monument' : 'National Seashore',
  description: 'Official description', states: 'WY,MT,ID', url: 'https://www.nps.gov/test/',
  latitude: '44.59824417', longitude: '-110.5471695',
  topics: [{ name: 'Wetlands' }], activities: [{ name: 'Hiking' }]
}));
records[0].parkCode = 'yell';
records[1].latitude = '';
records[1].longitude = '';

let checks = 0;
function findLastIndex(values, predicate) {
  for (let index = values.length - 1; index >= 0; index--) {
    if (predicate(values[index], index, values)) return index;
  }
  return -1;
}
function check(name, action) {
  action();
  checks++;
  console.log(`PASS ${name}`);
}
check('public-trip migration exposes only versioned shared expedition fields', () => {
  assert.match(publicTripSharingSql, /ADD COLUMN IF NOT EXISTS profile_visibility text/);
  assert.match(publicTripSharingSql, /WHEN is_public IS TRUE THEN 'passport' ELSE 'none'/);
  assert.match(publicTripSharingSql, /profile_visibility IN \('none', 'profile', 'passport'\)/);
  assert.match(publicTripSharingSql, /DROP POLICY IF EXISTS "Anyone can view public passports"/);
  assert.match(publicTripSharingSql, /REVOKE SELECT ON TABLE public\.cartovella_passports FROM anon/);
  assert.match(publicTripSharingSql, /public_trip_sharing_version = 1/);
  assert.match(publicTripSharingSql, /profile_visibility IN \('profile', 'passport'\)/);
  assert.match(publicTripSharingSql, /CASE WHEN profile_visibility = 'passport' THEN passport_data/);
  assert.match(publicTripSharingSql, /publicSharing'->>'enabled' = 'true'/);
  assert.match(publicTripSharingSql, /publicSharing'->>'includeDetails' = 'true'/);
  assert.match(publicTripSharingSql, /includeJournal/);
  assert.match(publicTripSharingSql, /photoIndexes/);
});
async function checkAsync(name, action) {
  await action();
  checks++;
  console.log(`PASS ${name}`);
}



const normalized = catalog.normalizeParks(records);
const yellowstone = normalized.find(p => p.id === 'yell');
check('exact API coordinates and official metadata', () => {
  assert.equal(yellowstone.lat, 44.59824417);
  assert.equal(yellowstone.lng, -110.5471695);
  assert.equal(yellowstone.name, records[0].fullName);
  assert.equal(yellowstone.designation, records[0].designation);
  assert.deepEqual(yellowstone.activities, ['Hiking']);
  assert.deepEqual(yellowstone.states, ['Wyoming', 'Montana', 'Idaho']);
});
check('all rarity tiers expose their canonical badge icons and colors', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(coordinateLookups.RARITY_TIERS)), {
    'Tourist Trap': { icon: '📸', color: '#cbd5e1' },
    'Beaten Path': { icon: '🥾', color: '#4ade80' },
    'Regional Staple': { icon: 'phosphor:compassRose', color: '#fac60b' },
    'Deep Cut': { icon: 'phosphor:mapTrifold', color: '#f4c98c' },
    'Hidden Gem': { icon: '💎', color: '#fbbf24' },
    'Uncharted': { icon: '🌌', color: '#f0abfc' }
  });
});
check('all 405 records and multiple designations retained', () => {
  assert.equal(normalized.length, 405);
  assert.equal(new Set(normalized.map(p => p.designation)).size, 2);
});
check('missing coordinates are null, not zero', () => {
  const unit = normalized.find(p => p.id === records[1].parkCode);
  assert.equal(unit.lat, null);
  assert.equal(unit.lng, null);
  assert.deepEqual(unit.biomes, []);
});
check('state milestones exclude DC and territories without losing official locations', () => {
  assert.equal(catalog.isUsState('Wyoming'), true);
  assert.equal(catalog.isUsState('District of Columbia'), false);
  assert.equal(catalog.isUsState('Virgin Islands'), false);
  const unit = catalog.normalizeParks([{ ...records[0], states: 'DC,VI' }, ...records.slice(1)])
    .find(p => p.id === 'yell');
  assert.deepEqual(unit.states, ['District of Columbia', 'Virgin Islands']);
});
check('legacy saves and combined units preserve visited status', () => {
  assert.deepEqual(catalog.migratePins({ yellowstone: 'v', banff: 'w', sequoia: 'w', kingscanyon: 'v' }),
    { yell: 'v', banff: 'w', seki: 'v' });
  assert.deepEqual(catalog.migratePins({ seki: 'v', sequoia: 'w' }), { seki: 'v' });
});
check('incomplete catalogs rejected', () => {
  assert.throws(() => catalog.normalizeParks(records.slice(0, 399)), /400/);
});
check('duplicate IDs rejected', () => {
  assert.throws(() => catalog.normalizeParks([...records, records[0]]), /duplicate/);
});
check('invalid coordinates rejected', () => {
  assert.throws(() => catalog.normalizeParks([{ ...records[0], latitude: '91' }, ...records.slice(1)]), /coordinates/);
});
check('unsafe official links rejected and display text escaped', () => {
  assert.throws(() => catalog.normalizeParks([{ ...records[0], url: 'javascript:alert(1)' }, ...records.slice(1)]), /Invalid/);
  assert.equal(catalog.escapeHtml('<img src="x"> & \'text\''), '&lt;img src=&quot;x&quot;&gt; &amp; &#39;text&#39;');
});

const starts = [];
const snapshot = await collectParks(async start => {
  starts.push(start);
  return { total: String(records.length), data: records.slice(start, start + 100) };
});
check('pagination fetches the final partial page and preserves raw metadata', () => {
  assert.deepEqual(starts, [0, 100, 200, 300, 400]);
  assert.equal(snapshot.total, 405);
  assert.deepEqual(snapshot.data, records);
  assert.ok(Number.isFinite(Date.parse(snapshot.fetchedAt)));
});
await assert.rejects(collectParks(async () => ({ total: '405', data: [] })), /pagination/);
checks++;
console.log('PASS empty API page rejected');
await assert.rejects(collectParks(async start => ({
  total: start ? '406' : '405', data: records.slice(start, start + 100)
})), /pagination/);
checks++;
console.log('PASS changing API totals rejected');

const html = (await readFile(new URL('./index.html', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const expeditionUi = await readFile(new URL('./expedition-ui.js', import.meta.url), 'utf8');
const legacyRoute = await readFile(new URL('../wanderlog/index.html', import.meta.url), 'utf8');
check('favicon uses the tightly cropped simplified logo at full size', () => {
  assert.match(html, /rel="icon" type="image\/png" href="assets\/logos\/simplified-cartovella-favicon\.png\?v=2"/);
  assert.equal(faviconPng.toString('hex', 0, 8), '89504e470d0a1a0a');
  assert.equal(faviconPng.readUInt32BE(16), 512);
  assert.equal(faviconPng.readUInt32BE(20), 512);
  assert.match(html, /class="relative flex h-12 w-12 shrink-0 items-center justify-center"[\s\S]*?class="h-8 w-8 object-contain"/);
});
check('Miku is unlocked only by the clickable logo-book easter egg on the Explorer Profile', () => {
  assert.match(html, /id="btnMikuEasterEgg"[^>]*title="Secret page"[^>]*cursor-pointer/);
  assert.match(html, /AppState\.currentTab !== 'passport' \|\| AppState\.viewOnly \|\| mikuEggUnlocked/);
  assert.match(html, /btnMikuEasterEgg'\)\.addEventListener\('click', unlockMikuEasterEgg\)/);
  assert.match(html, /function unlockMikuEasterEgg\(\)[\s\S]*?AppState\.currentTab !== 'passport' \|\| AppState\.viewOnly/);
});
const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
  .map(match => /src="\.\/expedition-ui\.js(?:\?[^"]*)?"/.test(match[0]) ? expeditionUi : match[1]);
check('every inline script parses', () => scripts.forEach(script => new vm.Script(script)));
check('RPG Map keeps its fog-of-war icon and Route Map uses the Phosphor Path icon', () => {
  assert.match(html, /rpgMap: 'fog-of-war-icon\.svg'/);
  assert.match(html, /routeMap: 'path'/);
  assert.match(html, /id="navMap"[^>]*>[\s\S]*?data-cartovella-icon="rpgMap"/);
  assert.match(html, /#navTabs \.header-icon \{ width: 2\.5rem; height: 2\.5rem; \}/);
  assert.match(html, /@media \(min-width: 768px\) \{\s*#navTabs \.header-icon \{ width: 4rem; height: 4rem; \}\s*\}/);
  assert.match(html, /id="navMap"[^>]*>[\s\S]*?data-icon-class="h-6 w-6 md:h-10 md:w-10"/);
  assert.match(html, /id="navBucketlist"[^>]*>[\s\S]*?data-cartovella-icon="travelLedger"/);
  assert.match(html, /id="navExplorer"[^>]*>[\s\S]*?data-cartovella-icon="explorerProfile"/);
  assert.match(html, /id="navScratch"[^>]*>[\s\S]*?data-cartovella-icon="scratchMap"/);
  assert.match(html, /id="navTravel"[^>]*>[\s\S]*?data-icon-class="h-9 w-9 md:h-14 md:w-14"/);
  assert.match(html, /id="btnToggleTravelRoutes"[^>]*>[\s\S]*?data-cartovella-icon="routeMap"/);
  assert.match(html, /id="btnToggleTravelRoutes"[^>]*>[\s\S]*?data-icon-class="h-5 w-5"/);
  assert.match(html, /href="https:\/\/cdn\.jsdelivr\.net\/npm\/@phosphor-icons\/web@2\.1\.1\/src\/duotone\/style\.css"/);
  assert.match(html, /id="homeBaseModal"[\s\S]*?data-cartovella-icon="citadel"[^>]*data-icon-color="#124777"[^>]*data-icon-secondary-color="#36506b"/);
  assert.match(html, /id="btnHomeSignIn"[\s\S]*?data-cartovella-icon="cloud"[^>]*data-icon-color="#124777"[^>]*data-icon-secondary-color="#36506b"/);
  for (const [name, className] of Object.entries({
    compass: 'ph-compass', compassRose: 'ph-compass-rose', listChecks: 'ph-list-checks', path: 'ph-path',
    notebook: 'ph-notebook', userCircle: 'ph-user-circle', house: 'ph-house', shareFat: 'ph-share-fat',
    shareNetwork: 'ph-share-network', floppyDisk: 'ph-floppy-disk', downloadSimple: 'ph-download-simple',
    uploadSimple: 'ph-upload-simple', cloudCheck: 'ph-cloud-check', cloudSlash: 'ph-cloud-slash',
    cloudWarning: 'ph-cloud-warning', cloudX: 'ph-cloud-x', gear: 'ph-gear', info: 'ph-info',
    warning: 'ph-warning', mapTrifold: 'ph-map-trifold'
  })) {
    assert.match(html, new RegExp(`${name}: \\{ className: '${className}',`));
  }
  for (const [name, className] of Object.entries({
    listChecks: 'ph-list-checks',
    mapTrifold: 'ph-map-trifold',
    userCircle: 'ph-user-circle'
  })) {
    assert.ok(html.includes(`${name}: { className: '${className}', color: '#fac60b', secondaryColor: '#eba400' }`));
  }
});
check('refresh restores the signed-in UI and local atlas before supplemental data finishes loading', () => {
  const startup = html.slice(html.indexOf("window.addEventListener('DOMContentLoaded'"));
  const startApp = html.slice(html.indexOf('async function startApp()'));
  assert.ok(startup.indexOf('updateAuthUI()') < startup.indexOf('appReady = startApp()'));
  assert.ok(startup.indexOf('appReady = startApp()') < startup.indexOf('loadFromCloud()'));
  assert.match(startApp, /await loadCoreGeoDatasets\(\)[\s\S]*?initMap\(\)/);
  assert.match(startup, /await finishStartupDatasets\(\)/);
  assert.doesNotMatch(html, /cache:\s*'no-cache'/);
});
check('passport loading displays an accessible animated dog and keeps nested loading steps visible', () => {
  assert.equal(loadingDogSprite.readUInt32BE(16), 256);
  assert.equal(loadingDogSprite.readUInt32BE(20), 256);
  assert.match(html, /id="appLoadingOverlay"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /background-image: url\("\.\/assets\/Loading%20Animations\/Topdown%20-%20Pet%20-%20Dog\/Root_Idle\.png"\)/);
  assert.match(html, /width: 88px;\s+height: 88px;/);
  assert.match(html, /background-size: 352px 352px/);
  assert.match(html, /animation: loadingDogIdle 800ms steps\(4, end\) infinite/);
  assert.match(html, /@keyframes loadingDogIdle/);
  assert.doesNotMatch(html, /prefers-reduced-motion/);
});
check('Travel Ledger header is compact with no description beneath its title', () => {
  const header=html.slice(html.indexOf('<div id="tabContent-bucketlist"'),html.indexOf('<section id="bucketCityMatches"'));
  assert.ok(header.includes('>Checklist &amp; Catalog</h2>'));
  assert.ok(header.includes('Search and track parks, cities, and destinations.'));
  assert.ok(header.includes('grid-cols-1 sm:grid-cols-4'));
  assert.ok(header.includes('aria-label="Search destinations"'));
  assert.ok(header.includes('aria-label="Visit status"'));
  assert.ok(header.includes('id="bucketResultsCount"'));
});
function parseRouteFixture(text, filename) {
  context.routeFixture = text;
  context.routeFilename = filename;
  return JSON.parse(vm.runInContext('JSON.stringify(parseUploadedRouteFile(routeFixture, routeFilename))', context));
}
check('mobile RPG HUD starts collapsed with an accessible stats toggle', () => {
  const hudBodyStart = html.indexOf('<div id="rpgMapHudBody">');
  const hudContentEnd = html.indexOf('<!-- Quick Compass / Recenter on Home', hudBodyStart);
  const hudBody = html.slice(hudBodyStart, hudContentEnd);
  assert.ok(hudBodyStart >= 0 && hudContentEnd > hudBodyStart);
  assert.match(html, /@media \(max-width: 767px\)[\s\S]*#rpgMapHud:not\(\[data-collapsed="false"\]\) #rpgMapHudBody/);
  assert.match(html, /id="rpgMapHudToggle"[^>]*aria-controls="rpgMapHudBody"[^>]*aria-expanded="false"/);
  assert.match(html, /setRpgMapHudCollapsed\(window\.matchMedia\('\(max-width: 767px\)'\)\.matches\)/);
  assert.match(hudBody, /id="hudXpBar"/);
  assert.match(hudBody, /id="hudClearedPct"/);
  assert.match(hudBody, /id="hudCountiesCount"/);
  assert.match(hudBody, /id="hudActiveQuests"[^>]*aria-label="Active quest tracker"/);
  assert.ok(hudBody.indexOf('id="hudCountiesCount"') < hudBody.indexOf('id="hudActiveQuests"'));
  assert.ok(hudBody.indexOf('id="hudActiveQuests"') < hudBody.indexOf('Temporarily disabled: pin filtering'));
});
check('home citadel setup can be dismissed by its close button, backdrop, or Escape', () => {
  assert.match(html, /id="homeBaseModal" role="dialog" aria-modal="true" aria-labelledby="homeBaseModalTitle"/);
  assert.match(html, /id="btnCloseHomeModal" type="button" aria-label="Close home base setup"/);
  assert.match(html, /id="btnHomeSignIn"[^>]*>[\s\S]*?Sign In to an Existing Account/);
  assert.match(html, /btnHomeSignIn'\)\.addEventListener\('click', \(\) => toggleAuthModal\(true, 'signin'\)\)/);
  assert.match(html, /btnCloseHomeModal'\)\.addEventListener\('click', closeHomeModal\)/);
  assert.match(html, /event\.target === event\.currentTarget\) closeHomeModal\(\)/);
  assert.match(html, /event\.key === 'Escape'[\s\S]*?closeHomeModal\(\)/);
});
check('account dialog fits laptop viewports, scrolls internally, and opens at the top', () => {
  const modal = html.slice(html.indexOf('id="authModal"'), html.indexOf('id="authViewLoggedOut"'));
  assert.match(modal, /id="authModalContent"[^>]*max-w-5xl[^>]*max-h-\[calc\(100vh-2rem\)\][^>]*max-h-\[calc\(100dvh-2rem\)\][^>]*overflow-y-auto/);
  assert.match(html, /id="authViewLoggedIn"[^>]*[\s\S]*?md:grid-cols-2/);
  assert.match(html, /modalContent\.scrollTop = 0/);
  assert.match(html, /const focusTarget = cloudSession \? document\.getElementById\('btnCloseAuthModal'\)/);
});
check('existing sign-in and account creation use separate views, with username only on sign-up', () => {
  const chooser = html.slice(html.indexOf('id="authViewOptions"'), html.indexOf('id="authViewSignIn"'));
  const signIn = html.slice(html.indexOf('id="authViewSignIn"'), html.indexOf('id="authViewSignUp"'));
  const signUp = html.slice(html.indexOf('id="authViewSignUp"'), html.indexOf('id="authErrorMsg"'));
  assert.match(chooser, /Sign In to an Existing Account/);
  assert.match(chooser, /Create a New Account/);
  assert.doesNotMatch(signIn, /authSignupUsername/);
  assert.match(signIn, /id="authEmail"/);
  assert.match(signUp, /id="authSignupUsername"[^>]*required/);
  assert.match(signUp, /id="authSignupEmail"/);
  assert.match(signUp, /id="authSignupPassword"/);
  assert.match(html, /btnHomeSignIn'\)\.addEventListener\('click', \(\) => toggleAuthModal\(true, 'signin'\)\)/);
});
check('character customization appears above the stage and progress summary', () => {
  assert.ok(html.indexOf('id="characterCustomization"') < html.indexOf('id="characterStage"'));
  assert.ok(html.indexOf('id="characterStage"') < html.indexOf('id="characterProgressSummary"'));
});
check('coupled local scripts use a shared release URL so cached old assets cannot break new HTML', () => {
  const sources = [...html.matchAll(/<script src="(\.\/[^"]+)"/g)].map(match => match[1]);
  assert.equal(sources.length, 10);
  assert.ok(sources.every(source => source.endsWith('?v=20261130-release-v2')));
  assert.ok(sources.some(source => source.startsWith('./character-creator.js?')));
  assert.ok(sources.some(source => source.startsWith('./expedition-ui.js?')));
});
await checkAsync('production styles are precompiled and include runtime-created UI utilities', async () => {
  const styles = await readFile(new URL('./styles.css', import.meta.url), 'utf8');
  assert.ok(html.includes('./styles.css?v=20261130-styles-v1'));
  assert.ok(!html.includes('cdn.tailwindcss.com'));
  assert.ok(!html.includes('tailwind.config'));
  assert.ok(styles.length < 100000);
  for (const utility of ['.hidden{display:none}', '.transition-colors{', '.font-sans{', '.text-sky-200{',
    '.text-orange-500{', '.border-orange-500\\/30{', '.bg-orange-500\\/10{',
    '.max-h-\\[calc\\(100dvh-2rem\\)\\]{', '.overscroll-contain{']) {
    assert.ok(styles.includes(utility), `Missing utility ${utility}`);
  }
});
check('legacy app URL redirects to Cartovella while preserving share-link query and hash', () => {
  assert.match(legacyRoute, /window\.location\.replace\(`\.\.\/cartovella\/\$\{window\.location\.search\}\$\{window\.location\.hash\}`\)/);
  assert.match(legacyRoute, /href="\.\.\/cartovella\/"/);
});
check('storage-risk banner and unfinished-trip recovery controls are present', () => {
  assert.match(html, /id="storageWarning"[^>]*role="status"/);
  assert.match(html, /id="btnStorageExport"/);
  assert.match(html, /id="unfinishedDraftNotice"/);
  assert.match(expeditionUi, /indexedDB\.open\(name, 1\)/);
  assert.match(expeditionUi, /EXPEDITION_DRAFT_DB = 'cartovella-local-recovery'/);
  assert.match(expeditionUi, /LEGACY_EXPEDITION_DRAFT_DB = 'wanderlog-local-recovery'/);
  assert.match(expeditionUi, /btnRestoreDraftFromTravel/);
  assert.match(expeditionUi, /downloadExpeditionRecovery/);
});
check('floating XP UI has an accessible, fixed-position output layer and rainbow Mythic styling', () => {
  assert.match(html, /id="xpFloaterLayer"[^>]*aria-hidden="true"/);
  assert.match(html, /\.xp-floater\[data-rarity="mythic"\][\s\S]*?background-clip:\s*text/);
});
check('National Parks is a Scratch Map dataset, not a separate navigation page, with an expanded checklist', () => {
  assert.ok(html.includes('id="btnScratchNationalParks"'));
  assert.ok(html.includes('id="btnScratchWorldSubdivisions"'));
  assert.ok(html.includes('World States / Provinces'));
  assert.ok(html.includes('id="scratchCountyCountryFilter"'));
  assert.ok(html.includes('Counties &amp; Districts'));
  assert.ok(html.includes("'subdivisions'"));
  assert.ok(!html.includes('data-tab="nationalparks"'));
  assert.ok(!html.includes('id="tabContent-nationalparks"'));
  assert.ok(html.includes('id="scratchNationalParks"'));
  assert.match(html, /<details open[^>]*>\s*<summary[^>]*>All parks — accessible checklist/);
});
check('Travel Ledger destinations render in a single full-width column', () => {
  assert.match(html, /<div class="grid grid-cols-1 gap-3" id="bucketListGrid">/);
  assert.doesNotMatch(html, /id="bucketListGrid"[^>]*md:grid-cols-2/);
});

const elements = new Map();
const localStorageRecords = new Map();
const localStorage = {
  get length() { return localStorageRecords.size; },
  key(index) { return [...localStorageRecords.keys()][index] ?? null; },
  getItem(key) { return localStorageRecords.get(String(key)) ?? null; },
  setItem(key, value) { localStorageRecords.set(String(key), String(value)); },
  removeItem(key) { localStorageRecords.delete(String(key)); }
};
class TestXmlElement {
  constructor(tagName, textContent = '', children = []) {
    this.tagName = tagName;
    this.localName = tagName.split(':').pop();
    this.textContent = textContent;
    this.children = children;
  }
  getElementsByTagName(name) {
    const descendants = this.children.flatMap(child => [child, ...child.getElementsByTagName('*')]);
    return name === '*' ? descendants : descendants.filter(child => child.tagName === name || child.localName === name);
  }
}
class TestDOMParser {
  parseFromString(text) {
    const parsePlacemarkChildren = content => {
      const children = [];
      const name = content.match(/<([^\s:>]+:)?name\b[^>]*>([\s\S]*?)<\/\1name\s*>/i);
      if (name) children.push(new TestXmlElement(`${name[1] || ''}name`, name[2]));
      for (const match of content.matchAll(/<([^\s:>]+:)?Point\b[^>]*>([\s\S]*?)<\/\1Point\s*>/gi)) {
        const coordinates = [...match[2].matchAll(
          /<([^\s:>]+:)?coordinates\b[^>]*>([\s\S]*?)<\/\1coordinates\s*>/gi
        )].map(coordinate =>
          new TestXmlElement(`${coordinate[1] || ''}coordinates`, coordinate[2]));
        children.push(new TestXmlElement(`${match[1] || ''}Point`, '', coordinates));
      }
      return children;
    };
    const placemarks = [...text.matchAll(
      /<([^\s:>]+:)?Placemark\b[^>]*>([\s\S]*?)<\/\1Placemark\s*>/gi
    )].map(match => ({
      element: new TestXmlElement(
        `${match[1] || ''}Placemark`, '', parsePlacemarkChildren(match[2])),
      content: match[2]
    }));
    const parseBlocks = (tag, content, childTag) => [...content.matchAll(
      new RegExp(`<([\\w.-]*:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/\\1${tag}\\s*>`, 'gi')
    )].map(match => {
      const children = childTag ? [...match[2].matchAll(
        new RegExp(`<([\\w.-]*:)?${childTag}\\b[^>]*>([\\s\\S]*?)<\\/\\1${childTag}\\s*>`, 'gi')
      )].map(child => new TestXmlElement(`${child[1] || ''}${childTag}`, child[2])) : [];
      return new TestXmlElement(`${match[1] || ''}${tag}`, '', children);
    });
    placemarks.forEach(({ element, content }) => {
      element.children.push(...parseBlocks('LineString', content, 'coordinates'));
      element.children.push(...parseBlocks('Track', content, 'coord'));
    });
    return new TestXmlElement('document', '', placemarks.map(({ element }) => element));
  }
}
function element(id) {
  if (!elements.has(id)) {
    const classes = new Set(id === 'viewingPublicAtlasBanner' ? ['hidden'] : []);
    elements.set(id, {
      value: ['bucketFilterStatus', 'bucketFilterType', 'bucketFilterRarity'].includes(id) ? 'all' :
        id === 'globalRoutesColorMode' ? 'mode' :
          id === 'globalRoutesLineStyle' ? 'auto' : '',
      checked: id === 'globalRoutesShowStops',
      disabled: id === 'globalRoutesCustomTitle',
      textContent: '', innerHTML: '', style: {}, dataset: {}, children: [],
      classList: {
        add(...names) { names.forEach(name => classes.add(name)); },
        remove(...names) { names.forEach(name => classes.delete(name)); },
        toggle(name, force) {
          const shouldAdd = force === undefined ? !classes.has(name) : force;
          if (shouldAdd) classes.add(name);
          else classes.delete(name);
          return shouldAdd;
        },
        contains(name) { return classes.has(name); }
      },
      attributes: {}, handlers: {}, addEventListener(name, handler) { this.handlers[name] = handler; },
      querySelectorAll: () => [], focus() {}, scrollTo() {}, scrollIntoView() {},
      replaceChildren(...children) { this.children = children; this.innerHTML = ''; }, reset() {},
      setAttribute(name, value) { this.attributes[name] = value; },
      appendChild(child) { this.children.push(child); this.innerHTML += child.innerHTML; },
      prepend(child) { this.innerHTML = child.innerHTML + this.innerHTML; }
    });
  }
  return elements.get(id);
}
const context = vm.createContext({
  NpsCatalog: catalog, NationalParksScratch: nationalParksScratch, Ecoregions: ecoregions, InternationalParks: internationalCatalog, CoordinateLookups: coordinateLookups, TravelLedger: travelLedger, CharacterCreator: characterCreator,
  CartovellaConfig: { rarityEndpoint: 'https://api.devonoverbey.com/rarity' },
  tailwind: {}, console, Intl, URL, URLSearchParams, AbortController, AbortSignal,
  requestAnimationFrame: callback => callback(), setTimeout() {}, clearTimeout() {},
  localStorage, Headers,
  DOMParser: TestDOMParser,
  document: {
    body: { classList: { toggle() {}, add() {}, remove() {} } },
    getElementById: element,
    querySelector: selector => selector === '#navTabs [data-tab="scratch"]'
      ? element('navScratch') : element(`query-${selector}`),
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: tag => tag === 'canvas' ? { width: 0, height: 0, getContext: () => null } : element(`created-${elements.size}`)
  },
  window: { addEventListener() {}, matchMedia: () => ({ matches: true }) },
  fetch: async url => ({ ok: true, json: async () => url.includes('wikidata') ? wikidata : url.includes('worldwide') ? worldwide : snapshot })
});
const testConsole = context.console;
scripts.forEach(script => vm.runInContext(script, context));
check('reset all progress requires an unchecked confirmation checkbox before proceeding', () => {
  assert.match(html, /<input id="confirmResetProgress" type="checkbox"/);
  assert.match(html, /Are you sure you want to reset all progress\?/);
  assert.match(html, /id="btnConfirmResetProgress" type="button" disabled/);
  const modal = element('resetProgressModal');
  const checkbox = element('confirmResetProgress');
  const confirmButton = element('btnConfirmResetProgress');
  const originalState = JSON.parse(vm.runInContext(
    'JSON.stringify({ homeBase: AppState.homeBase, pins: AppState.pins, viewOnly: AppState.viewOnly })', context));
  const originalReset = vm.runInContext('resetAllProgress', context);
  let stateBefore;
  let resetCalls = 0;
  try {
    context.testResetProgressAction = () => { resetCalls++; };
    vm.runInContext(`
      AppState.viewOnly=false;
      AppState.homeBase={name:'Confirmation Test',lat:40,lng:-105,radiusKm:24.14};
      AppState.pins={confirmation_test:'v'};
      resetAllProgress=testResetProgressAction;
    `, context);
    stateBefore = vm.runInContext(
      'JSON.stringify({ homeBase: AppState.homeBase, pins: AppState.pins })', context);
    modal.classList.add('hidden');
    element('btnResetData').handlers.click();
    assert.equal(modal.classList.contains('hidden'), false);
    assert.equal(checkbox.checked, false);
    assert.equal(confirmButton.disabled, true);
    confirmButton.handlers.click();
    assert.equal(resetCalls, 0);
    checkbox.checked = true;
    checkbox.handlers.change();
    assert.equal(confirmButton.disabled, false);
    confirmButton.handlers.click();
    assert.equal(resetCalls, 1);
    assert.equal(vm.runInContext(
      'JSON.stringify({ homeBase: AppState.homeBase, pins: AppState.pins })', context), stateBefore);
    element('btnCancelResetProgress').handlers.click();
    assert.equal(modal.classList.contains('hidden'), true);
    assert.equal(checkbox.checked, false);
    assert.equal(confirmButton.disabled, true);
  } finally {
    context.testOriginalResetProgress = originalReset;
    vm.runInContext(`
      resetAllProgress=testOriginalResetProgress;
      Object.assign(AppState, JSON.parse(${JSON.stringify(JSON.stringify(originalState))}));
      closeResetProgressConfirmation();
    `, context);
  }
});
check('biome icons render from supplied SVG assets', () => {
  assert.equal(vm.runInContext("biomeIconMarkup('3')", context),
    '<img src="assets/icons/tropical-conifer-icon.svg" class="h-4 w-4 align-middle object-contain" alt="" aria-hidden="true">');
  assert.equal(vm.runInContext("biomeIconMarkup('3','h-4 w-4 shrink-0')", context),
    '<img src="assets/icons/tropical-conifer-icon.svg" class="h-4 w-4 shrink-0" alt="" aria-hidden="true">');
  assert.equal(vm.runInContext("biomeIconMarkup('4')", context),
    '<img src="assets/icons/temperate-broadleaf-icon.svg" class="h-4 w-4 align-middle object-contain" alt="" aria-hidden="true">');
  assert.equal(vm.runInContext("biomeIconMarkup('11')", context),
    '<img src="assets/icons/tundra-icon-3.svg" class="h-4 w-4 align-middle object-contain" alt="" aria-hidden="true">');
  assert.equal(vm.runInContext("window.biomeIconMarkup === biomeIconMarkup", context), true);
  assert.match(expeditionUi, /window\.biomeIconMarkup\(id, 'h-4 w-4 shrink-0'\)/);
  assert.match(expeditionUi, /class="inline-flex items-start gap-1[^"]*"[^>]*>\$\{window\.biomeIconMarkup/);
  assert.match(html, /data-atlas-pin-kind="biome"[^>]*class="inline-flex items-start gap-1/);
});
check('loading overlay reports nested operations and hides after the last operation finishes', () => {
  const firstTask = vm.runInContext("beginAppLoading('Reading passport…')", context);
  assert.equal(element('appLoadingMessage').textContent, 'Reading passport…');
  const secondTask = vm.runInContext("beginAppLoading('Restoring atlas…')", context);
  assert.equal(element('appLoadingMessage').textContent, 'Restoring atlas…');
  secondTask.finish();
  assert.equal(element('appLoadingMessage').textContent, 'Reading passport…');
  firstTask.finish();
  assert.equal(element('appLoadingOverlay').classList.contains('hidden'), true);
});
check('XP gain amounts map to the common-through-mythic rarity thresholds', () => {
  for (const [xp, rarity] of [
    [15, 'common'], [19, 'common'], [20, 'uncommon'], [34, 'uncommon'],
    [35, 'rare'], [49, 'rare'], [50, 'epic'], [74, 'epic'],
    [75, 'legendary'], [99, 'legendary'], [100, 'mythic']
  ]) {
    assert.equal(vm.runInContext(`xpGainRarity(${xp})`, context), rarity);
  }
  assert.equal(vm.runInContext('xpGainRarity(0)', context), null);
  const floater = vm.runInContext('showXpFloater(100)', context);
  assert.equal(floater.textContent, '+100 XP');
  assert.equal(floater.dataset.rarity, 'mythic');
  assert.equal(vm.runInContext('showXpFloater(0)', context), null);
});
check('public profile visibility migrates legacy consent without widening access', () => {
  assert.equal(vm.runInContext(`normalizePublicProfile({username:'Devon',is_public:true}).visibility`, context), 'passport');
  assert.equal(vm.runInContext(`normalizePublicProfile({username:'devon',is_public:false}).visibility`, context), 'none');
  assert.equal(vm.runInContext(`normalizePublicProfile({visibility:'profile',is_public:true}).visibility`, context), 'profile');
  assert.equal(vm.runInContext(`normalizePublicProfile({visibility:'none',is_public:true}).is_public`, context), false);
  assert.equal(vm.runInContext(`normalizePublicProfile({
    routeMapBackground:'parchment', routeMapColor:'emerald'
  }).routeMapBackground`, context), 'parchment');
  assert.equal(vm.runInContext(`normalizePublicProfile({
    routeMapBackground:'invalid', routeMapColor:'invalid'
  }).routeMapColor`, context), 'gold');
  const originalProfile = JSON.stringify(vm.runInContext('publicProfile', context));
  const originalWindow = context.window;
  try {
    context.window = { location: { origin: 'https://cartovella.example', pathname: '/cartovella/' } };
    vm.runInContext(`publicProfile = normalizePublicProfile({username:'devon',visibility:'profile'})`, context);
    assert.match(vm.runInContext('currentShareUrl()', context), /\?u=devon$/);
    vm.runInContext(`publicProfile = normalizePublicProfile({username:'devon',visibility:'none'})`, context);
    assert.equal(vm.runInContext('currentShareUrl()', context), null);
  } finally {
    vm.runInContext(`publicProfile = normalizePublicProfile(${originalProfile}); updatePublicProfileSettings()`, context);
    context.window = originalWindow;
  }
});
check('bulk trip sharing preselects all public content and validates the whole batch before saving', () => {
  const originalExpeditions = vm.runInContext('JSON.stringify(AppState.expeditions)', context);
  const originalCommitLedger = context.commitLedger;
  const originalViewOnly = vm.runInContext('AppState.viewOnly', context);
  const fixture = travelLedger.validateExpeditions([{
    id: 'bulk-trip', name: 'Bulk Review Trip', startDate: '2026-10-01', endDate: '2026-10-02',
    dayTrip: false, reason: 'A trip', countyIds: [], parkIds: [], customPoiIds: [],
    routeCoords: [[40, -105], [41, -106]],
    routeStops: [
      { kind: 'place', id: 'bulk-start', name: 'Start', coords: [40, -105] },
      { kind: 'place', id: 'bulk-end', name: 'Finish', coords: [41, -106] }
    ],
    transitTags: [], minElevationFt: null, maxElevationFt: null,
    journal: 'A journal entry.', photos: ['data:image/jpeg;base64,YWJjZA=='],
    publicSharing: { enabled: false, includeDetails: false, includeJournal: false, photoIndexes: [] }
  }], coordinateLookups);
  try {
    context.commitLedger = change => change();
    vm.runInContext(`AppState.viewOnly = false; AppState.expeditions = ${JSON.stringify(fixture)}`, context);
    vm.runInContext(`openBulkTripSharingDialog('share')`, context);
    const sharingMarkup = element('bulkTripSharingContent').innerHTML;
    assert.match(sharingMarkup, /data-bulk-field="enabled"[^>]*checked/);
    assert.match(sharingMarkup, /data-bulk-field="includeDetails"[^>]*checked/);
    assert.match(sharingMarkup, /data-bulk-field="includeJournal"[^>]*checked/);
    assert.match(sharingMarkup, /data-bulk-field="photo" data-bulk-photo="0"[^>]*checked/);
    assert.match(element('bulkTripSharingIntro').textContent, /details, journal text, and photos/);
    vm.runInContext(`updateExpeditionSharingSettings([{
      id:'bulk-trip',publicSharing:{enabled:true,includeDetails:true,includeJournal:true,photoIndexes:[0]}
    }])`, context);
    assert.equal(vm.runInContext('AppState.expeditions[0].publicSharing.enabled', context), true);
    const beforeInvalidBatch = vm.runInContext('JSON.stringify(AppState.expeditions)', context);
    assert.throws(() => vm.runInContext(`updateExpeditionSharingSettings([
      {id:'bulk-trip',publicSharing:{enabled:false,includeDetails:true,includeJournal:true,photoIndexes:[]}},
      {id:'missing-trip',publicSharing:{enabled:false,includeDetails:false,includeJournal:false,photoIndexes:[]}}
    ])`, context), /missing or duplicated/);
    assert.equal(vm.runInContext('JSON.stringify(AppState.expeditions)', context), beforeInvalidBatch);
    vm.runInContext(`openBulkTripSharingDialog('unshare')`, context);
    assert.match(element('bulkTripSharingTitle').textContent, /Unshare all trips/);
    assert.match(element('bulkTripSharingContent').innerHTML, /All 1 trip will become private/);
  } finally {
    context.commitLedger = originalCommitLedger;
    vm.runInContext(`AppState.expeditions = ${originalExpeditions}; AppState.viewOnly = ${originalViewOnly}`, context);
  }
});
check('auth navigation switches between separate existing-user and account-creation views', () => {
  vm.runInContext(`setAuthView('signin')`, context);
  assert.equal(element('authViewSignIn').classList.contains('hidden'), false);
  assert.equal(element('authViewSignUp').classList.contains('hidden'), true);
  vm.runInContext(`setAuthView('signup')`, context);
  assert.equal(element('authViewSignIn').classList.contains('hidden'), true);
  assert.equal(element('authViewSignUp').classList.contains('hidden'), false);
  vm.runInContext(`setAuthView('options')`, context);
  assert.equal(element('authViewOptions').classList.contains('hidden'), false);
});
check('passport field registry round-trips defaults and unknown future fields', () => {
  const keys = JSON.parse(vm.runInContext('JSON.stringify(Object.keys(PASSPORT_FIELDS))', context));
  assert.deepEqual(keys, [
    'homeBase', 'pins', 'regions', 'counties', 'customPois', 'expeditions',
    'expeditionPromotions', 'parkRarity', 'nationalParkScratch', 'statusOverrides',
    'character', 'clearedPolygons', 'routes', 'mode'
  ]);
  const source = {
    version: 2,
    homeBase: { name: 'Cloud Home', lat: 40, lng: -105, radiusKm: travelLedger.homeRadiusKm },
    futureFeature: { enabled: true }
  };
  vm.runInContext(`applyPassport(migratePassport(${JSON.stringify(source)}))`, context);
  const payload = JSON.parse(vm.runInContext('JSON.stringify(passportPayload())', context));
  assert.deepEqual(payload.futureFeature, source.futureFeature);
  assert.equal(Object.hasOwn(payload, 'extraPassportFields'), false);
  assert.deepEqual(payload.pins, {});
  assert.deepEqual(payload.routes, []);
  assert.deepEqual(payload.character, characterCreator.DEFAULT_CHARACTER);
});
check('character stage and Explorer Profile share one section without a redundant heading', () => {
  const passportContent = html.slice(html.indexOf('id="tabContent-passport"'), html.indexOf('id="tabContent-travel"'));
  const profileSection = passportContent.slice(
    passportContent.indexOf('<!-- Explorer Profile and Character -->'),
    passportContent.indexOf('<!-- Master Statistics Bento Box -->')
  );
  assert.ok(profileSection.includes('aria-labelledby="passportClassName"'));
  assert.ok(profileSection.indexOf('id="passportClassName"') < profileSection.indexOf('id="characterStage"'));
  assert.ok(profileSection.indexOf('id="passportHomeText"') < profileSection.indexOf('id="characterStage"'));
  assert.ok(profileSection.indexOf('id="passportExploredPct"') < profileSection.indexOf('id="characterStage"'));
  assert.ok(profileSection.indexOf('id="characterStage"') < profileSection.indexOf('id="characterProgressSummary"'));
  assert.doesNotMatch(profileSection, /Your Explorer|Your character and current scene/);
  assert.doesNotMatch(profileSection, /id="passportAvatar"/);
  assert.doesNotMatch(profileSection, /id="passportLevelBadge"|id="passportTotalXp"|id="passportCoins"/);
  assert.match(html, /id="characterCustomizationToggle"[^>]*aria-controls="characterCustomization"[^>]*aria-expanded="false"[^>]*title="Customize your character"/);
  assert.match(html, /id="characterCustomization" hidden/);
  assert.match(html, /CharacterCreator\.render\(\{[\s\S]*?achievements: ACHIEVEMENTS/);
  assert.match(html, /customizeButton: document\.getElementById\('characterCustomizationToggle'\)/);
  assert.match(html, /character: \(\) => CharacterCreator\.normalizeCharacter\(\)/);
  const achievementIds = new Set(JSON.parse(vm.runInContext(
    'JSON.stringify(ACHIEVEMENTS.map(achievement => achievement.id))', context
  )));
  const unlockIds = [
    characterCreator.OUTFIT_CATALOG, characterCreator.HAT_CATALOG,
    characterCreator.ACCESSORY_CATALOG, characterCreator.PET_CATALOG,
    characterCreator.BACKGROUND_CATALOG
  ].flat().map(item => item.unlock.id).filter(Boolean);
  unlockIds.forEach(id => assert.ok(achievementIds.has(id), `missing achievement ${id}`));
  vm.runInContext('applyPassport(migratePassport({version:2}))', context);
  assert.equal(vm.runInContext('hasPassportData(passportPayload())', context), false);
});
check('questlines render in the Explorer Profile and use one shared destination', () => {
  assert.match(html, /id="passportQuestlinesSection"[^>]*aria-labelledby="questlinesTitle"/);
  assert.match(html, /id="questsContainer"/);
  assert.match(html, /id="questlineCompletionSummary"/);
  assert.doesNotMatch(html, /data-tab="questlines"|id="tabContent-questlines"|id="mainQuestlinesContainer"/);
  assert.match(html, /function questEvidence\(/);
  assert.match(html, /function questEvidenceMarkup\(/);
  assert.match(html, /function renderQuestlineViews\(stats\)[\s\S]*renderQuestlinesContainer\(document\.getElementById\('questsContainer'\), stats/);
});
await checkAsync('bulk passport geography preparation yields without modifying current travel data', async () => {
  await vm.runInContext(`(async () => {
    const savedParks = PARKS;
    const savedIndexes = coordinateIndexes;
    const savedLookup = cachedPoliticalAt;
    const savedYield = yieldToMain;
    const previousPassport = JSON.stringify(passportPayload());
    try {
      PARKS = Array.from({ length: 40 }, (_, i) => ({id: 'batch-' + i, lat: i, lng: i}));
      coordinateIndexes = {};
      const points = [];
      let yields = 0;
      let lastBatch = 0;
      cachedPoliticalAt = (lat, lng) => { points.push([lat, lng]); };
      yieldToMain = async () => {
        if (points.length - lastBatch > 16) throw new Error('Geography batch blocked too long.');
        lastBatch = points.length;
        yields++;
      };
      const incoming = {
        pins: Object.fromEntries(PARKS.slice(0, 39).map(park => [park.id, 'v'])),
        expeditions: [{ parkIds: ['batch-0', 'batch-39'] }],
        homeBase: { lat: 45, lng: 45 }
      };
      await preparePassportGeography(incoming);
      if (yields !== 3 || points.length !== 41) throw new Error('Expected three geography batches with deduplicated parks.');
      if (JSON.stringify(passportPayload()) !== previousPassport) throw new Error('Preparation changed existing travel records.');
      coordinateIndexes = null;
      await preparePassportGeography(incoming);
      if (points.length !== 41) throw new Error('Geography must not run before indexes are loaded.');
    } finally {
      PARKS = savedParks;
      coordinateIndexes = savedIndexes;
      cachedPoliticalAt = savedLookup;
      yieldToMain = savedYield;
    }
  })()`, context);
});
check('stats stop county biome lookups once all catalog biomes are collected', () => {
  vm.runInContext(`{
    const savedPassport = passportPayload();
    const savedCountyBiome = countyBiome;
    const savedBiomes = BIOMES;
    try {
      BIOMES = Object.fromEntries(Array.from({ length: 14 }, (_, i) =>
        [String(i + 1), { rarity: 'common', xp: 0 }]));
      applyPassport(migratePassport({ version: 2 }));
      AppState.customPois = [{
        id: 'test-all-biomes', status: 'v', lat: 0, lng: 0,
        biomes: Object.keys(BIOMES),
        political: { countries: [], states: [], counties: [] }
      }];
      AppState.counties = Object.fromEntries(Array.from({ length: 3231 }, (_, i) =>
        [String(i).padStart(5, '0'), 'v']));
      let lookups = 0;
      countyBiome = () => { lookups++; return '14'; };
      if (computeStats().biomesSet.size !== 14 || lookups !== 0) {
        throw new Error('Completed biome collection must not resolve thousands of county polygons.');
      }
      AppState.customPois[0].biomes = Object.keys(BIOMES).slice(0, 13);
      if (computeStats().biomesSet.size !== 14 || lookups !== 1) {
        throw new Error('County lookups must stop immediately after finding the last missing biome.');
      }
      AppState.counties = { '00001': 'w', '00002': 't', '00003': 'v', '00004': 'l' };
      lookups = 0;
      countyBiome = () => { lookups++; return null; };
      if (computeStats().biomesSet.size !== 13 || lookups !== 2) {
        throw new Error('Incomplete biome collections must still resolve all visited/lived counties.');
      }
    } finally {
      countyBiome = savedCountyBiome;
      BIOMES = savedBiomes;
      applyPassport(savedPassport);
    }
  }`, context);
});
check('every saved expedition earns base XP and route distance adds capped XP in every mode', () => {
  const degreeMiles = travelLedger.distanceMiles({ lat: 0, lng: 0 }, { lat: 0, lng: 1 });
  context.expeditionXpFixture = {
    routeStops: [{ coords: [0, 0] }, { coords: [0, 1] }],
    routeLegs: [{ mode: 'flight', routeCoords: [] }]
  };
  assert.ok(Math.abs(vm.runInContext('expeditionDistanceMiles(expeditionXpFixture)', context) - degreeMiles) < 0.001);
  assert.equal(vm.runInContext('expeditionExperiencePoints(expeditionXpFixture)', context), 5);
  context.expeditionXpFixture = { routeCoords: [] };
  assert.equal(vm.runInContext('expeditionExperiencePoints(expeditionXpFixture)', context), 5);
  context.expeditionXpFixture = { routeCoords: [[0, 0], [0, 20]] };
  assert.equal(vm.runInContext('expeditionExperiencePoints(expeditionXpFixture)', context), 60);
  delete context.expeditionXpFixture;
});
check('expedition XP weights each route leg by transit mode and caps counted distance at Earth circumference', () => {
  const milesPerLongitudeDegree = travelLedger.distanceMiles({ lat: 0, lng: 0 }, { lat: 0, lng: 1 });
  const stopsForMiles = miles => [
    { coords: [0, 0] },
    { coords: [0, miles / milesPerLongitudeDegree] }
  ];
  const scoreLeg = (mode, miles) => {
    context.expeditionXpFixture = {
      routeStops: stopsForMiles(miles),
      routeLegs: [{ mode, routeCoords: [] }]
    };
    return vm.runInContext('expeditionExperiencePoints(expeditionXpFixture)', context);
  };

  const flightXp = scoreLeg('flight', 150);
  const roadXp = scoreLeg('road', 150);
  const railXp = scoreLeg('rail', 150);
  const ferryXp = scoreLeg('ferry', 150);
  const awdXp = scoreLeg('awd', 150);
  const footXp = scoreLeg('foot', 150);
  assert.ok(flightXp < roadXp && roadXp < railXp && railXp === ferryXp && ferryXp < awdXp && awdXp < footXp);
  assert.equal(scoreLeg('foot', 10), 25);
  assert.equal(scoreLeg('road', 1001), 45);

  context.expeditionXpFixture = {
    routeStops: [0, 60, 120].map(longitude => ({ coords: [0, longitude / milesPerLongitudeDegree] })),
    routeLegs: [{ mode: 'flight' }, { mode: 'flight' }]
  };
  assert.equal(vm.runInContext('expeditionExperiencePoints(expeditionXpFixture)', context), 6);

  context.expeditionXpFixture = {
    routeStops: [0, 144, 288, 432].map(longitude => ({ coords: [0, longitude] })),
    routeLegs: [{ mode: 'road' }, { mode: 'road' }, { mode: 'road' }]
  };
  assert.ok(vm.runInContext('expeditionDistanceMiles(expeditionXpFixture)', context) > 24901);
  assert.equal(vm.runInContext('expeditionExperiencePoints(expeditionXpFixture)', context), 1001);
  context.expeditionXpFixture = { transitTags: ['flight', 'road'] };
  assert.equal(vm.runInContext('expeditionExperiencePoints(expeditionXpFixture, 150)', context), 6);
  assert.equal(vm.runInContext("expeditionExperiencePoints({ transitTags: ['road'] }, 30000)", context), 1001);
  delete context.expeditionXpFixture;
});
check('total passport XP includes each logged expedition', () => {
  const originalExpeditions = vm.runInContext('JSON.stringify(AppState.expeditions)', context);
  const milesPerLongitudeDegree = travelLedger.distanceMiles({ lat: 0, lng: 0 }, { lat: 0, lng: 1 });
  try {
    const before = vm.runInContext('computeStats().xp', context);
    const makeTrip = (id, miles) => ({
      id, name: id, startDate: null, endDate: null, dayTrip: false, reason: '',
      countyIds: [], parkIds: [], customPoiIds: [],
      routeCoords: miles === null ? [] : [[0, 0], [0, miles / milesPerLongitudeDegree]],
      transitTags: ['flight'], minElevationFt: null, maxElevationFt: null
    });
    context.expeditionXpFixture = makeTrip('short-flight', milesPerLongitudeDegree);
    vm.runInContext('AppState.expeditions = [expeditionXpFixture]', context);
    assert.equal(vm.runInContext('computeStats().xp', context) - before, 5);

    context.expeditionXpFixture = [50, 50, 50].map((miles, index) => makeTrip(`local-${index}`, miles));
    vm.runInContext('AppState.expeditions = expeditionXpFixture', context);
    assert.equal(vm.runInContext('computeStats().xp', context) - before, 90);

    context.expeditionXpFixture = [makeTrip('long-haul', 550)];
    vm.runInContext('AppState.expeditions = expeditionXpFixture', context);
    assert.equal(vm.runInContext('computeStats().xp', context) - before, 110);
  } finally {
    vm.runInContext(`AppState.expeditions = ${originalExpeditions}`, context);
    delete context.expeditionXpFixture;
  }
});
check('trip questlines count distinct saved trips and require regional stops within one trip', () => {
  const originalExpeditions = vm.runInContext('JSON.stringify(AppState.expeditions)', context);
  const originalPoliticalAt = context.cachedPoliticalAt;
  const milesPerLongitudeDegree = travelLedger.distanceMiles({ lat: 0, lng: 0 }, { lat: 0, lng: 1});
  try {
    context.questExpeditionFixture = [50, 75, 95, 150].map((miles, index) => ({
      id: `short-${index}`, routeCoords: [[0, 0], [0, miles / milesPerLongitudeDegree]]
    })).concat([{ id: 'unknown-distance', routeCoords: [] }]);
    vm.runInContext('AppState.expeditions = questExpeditionFixture', context);
    let progress = JSON.parse(vm.runInContext(
      "JSON.stringify(questProgress(QUESTLINES.find(quest => quest.id === 'localRambler')))", context
    ));
    assert.equal(progress.progress, 3);
    assert.equal(progress.complete, true);

    context.questExpeditionFixture = [{
      id: 'long-haul', routeCoords: [[0, 0], [0, 550 / milesPerLongitudeDegree]]
    }];
    vm.runInContext('AppState.expeditions = questExpeditionFixture', context);
    progress = JSON.parse(vm.runInContext(
      "JSON.stringify(questProgress(QUESTLINES.find(quest => quest.id === 'longHaul')))", context
    ));
    assert.equal(progress.complete, true);
    assert.equal(progress.label, '500 / 500 miles');

    context.cachedPoliticalAt = lat => ({
      states: ({ 1: ['Colorado'], 2: ['Utah'], 3: ['Wyoming'] })[lat] || [],
      countries: lat >= 10 ? ({ 10: ['Canada'], 11: ['Mexico'] })[lat] || [] : ['United States of America']
    });
    context.questExpeditionFixture = [{
      id: 'two-states', routeStops: [{ coords: [1, 0] }, { coords: [2, 0] }]
    }];
    vm.runInContext('AppState.expeditions = questExpeditionFixture', context);
    progress = JSON.parse(vm.runInContext(
      "JSON.stringify(questProgress(QUESTLINES.find(quest => quest.id === 'crossingPaths')))", context
    ));
    assert.equal(progress.complete, false);
    assert.equal(progress.label, '2 / 3 US states');

    context.questExpeditionFixture = [{
      id: 'three-states', routeStops: [{ coords: [1, 0] }, { coords: [2, 0] }, { coords: [3, 0] }]
    }];
    vm.runInContext('AppState.expeditions = questExpeditionFixture', context);
    progress = JSON.parse(vm.runInContext(
      "JSON.stringify(questProgress(QUESTLINES.find(quest => quest.id === 'crossingPaths')))", context
    ));
    assert.equal(progress.complete, true);

    context.questExpeditionFixture = [{
      id: 'two-countries', routeStops: [{ coords: [10, 0] }, { coords: [11, 0] }]
    }];
    vm.runInContext('AppState.expeditions = questExpeditionFixture', context);
    progress = JSON.parse(vm.runInContext(
      "JSON.stringify(questProgress(QUESTLINES.find(quest => quest.id === 'crossingPaths')))", context
    ));
    assert.equal(progress.complete, true);
  } finally {
    context.cachedPoliticalAt = originalPoliticalAt;
    vm.runInContext(`AppState.expeditions = ${originalExpeditions}`, context);
    delete context.questExpeditionFixture;
  }
});
check('questline evidence identifies the park statuses and trip logs that contribute', () => {
  const originalExpeditions = vm.runInContext('JSON.stringify(AppState.expeditions)', context);
  const originalPins = vm.runInContext('JSON.stringify(AppState.pins)', context);
  const originalPoliticalAt = context.cachedPoliticalAt;
  try {
    context.questEvidenceFixture = [
      {
        id: 'park-log', name: 'Utah parks loop', startDate: '2026-10-01',
        parkIds: ['zion'], customPoiIds: [], routeCoords: [[0, 0], [0, 1]],
        routeStops: [{ kind: 'park', id: 'zion', name: 'Zion', coords: [0, 0] }]
      },
      { id: 'local-a', name: 'Neighborhood walk', parkIds: [], customPoiIds: [], routeCoords: [[0, 0], [0, 1]] },
      { id: 'local-b', name: 'Short road trip', parkIds: [], customPoiIds: [], routeCoords: [[0, 0], [0, 1]] },
      { id: 'local-too-long', name: 'Longer local trip', parkIds: [], customPoiIds: [], routeCoords: [[0, 0], [0, 1]] },
      { id: 'long-haul', name: 'Coast to coast', parkIds: [], customPoiIds: [], routeCoords: [[0, 0], [0, 1]] },
      {
        id: 'regional-trip', name: 'Three-state crossing', parkIds: [], customPoiIds: [],
        routeCoords: [[0, 0], [0, 1]],
        routeStops: [1, 2, 3].map(lat => ({ kind: 'custom', id: `stop-${lat}`, coords: [lat, 0] }))
      }
    ];
    context.questEvidenceDistances = new Map([
      ['park-log', 120], ['local-a', 60], ['local-b', 95],
      ['local-too-long', 150], ['long-haul', 550], ['regional-trip', 400]
    ]);
    context.questMightyFiveParkIds = JSON.parse(vm.runInContext(
      "JSON.stringify(QUESTLINES.find(quest => quest.id === 'mighty5').parkIds)", context
    ));
    context.cachedPoliticalAt = lat => ({
      states: ({ 1: ['Colorado'], 2: ['Utah'], 3: ['Wyoming'] })[lat] || [],
      countries: ['United States of America']
    });
    vm.runInContext(
      'AppState.expeditions = questEvidenceFixture; AppState.pins = { [questMightyFiveParkIds[0]]: "v", [questMightyFiveParkIds[1]]: "l" }',
      context
    );

    const parkEvidence = JSON.parse(vm.runInContext(
      `JSON.stringify(questEvidence(QUESTLINES.find(quest => quest.id === 'mighty5'), questEvidenceDistances))`,
      context
    ));
    assert.equal(parkEvidence.entries.find(entry => entry.id === 'zion').visited, true);
    assert.equal(parkEvidence.entries.find(entry => entry.id === 'zion').expeditions[0].id, 'park-log');
    assert.equal(parkEvidence.entries[1].status, 'l');

    const localEvidence = JSON.parse(vm.runInContext(
      `JSON.stringify(questEvidence(QUESTLINES.find(quest => quest.id === 'localRambler'), questEvidenceDistances))`,
      context
    ));
    assert.deepEqual(localEvidence.entries.map(entry => entry.expedition.id), ['local-a', 'local-b']);

    const distanceEvidence = JSON.parse(vm.runInContext(
      `JSON.stringify(questEvidence(QUESTLINES.find(quest => quest.id === 'longHaul'), questEvidenceDistances))`,
      context
    ));
    assert.deepEqual(distanceEvidence.entries.map(entry => entry.expedition.id), ['long-haul']);

    const regionalEvidence = JSON.parse(vm.runInContext(
      `JSON.stringify(questEvidence(QUESTLINES.find(quest => quest.id === 'crossingPaths'), questEvidenceDistances))`,
      context
    ));
    assert.deepEqual(regionalEvidence.entries.map(entry => entry.expedition.id), ['regional-trip']);
    assert.deepEqual(regionalEvidence.entries[0].states, ['Colorado', 'Utah', 'Wyoming']);
  } finally {
    context.cachedPoliticalAt = originalPoliticalAt;
    vm.runInContext(`AppState.expeditions = ${originalExpeditions}; AppState.pins = ${originalPins}`, context);
    delete context.questEvidenceFixture;
    delete context.questEvidenceDistances;
    delete context.questMightyFiveParkIds;
  }
});
const cloudTestPassport = vm.runInContext('JSON.stringify(passportPayload())', context);
const cloudTestSession = vm.runInContext('cloudSession', context);
const cloudTestHydrated = vm.runInContext('cloudHydrated', context);
const cloudTestStoredPassport = localStorage.getItem('cartovella_state');
const cloudTestStoredSession = localStorage.getItem('cartovella_cloud_session');
const cloudTestStoredDirtyState = localStorage.getItem('cartovella_cloud_dirty');
const cloudTestPendingConflict = vm.runInContext('pendingCloudConflict', context);
const cloudTestFetch = context.fetch;
await checkAsync('cloud session refresh is shared and adopts tokens refreshed by another tab', async () => {
  const expiredSession = {
    access_token: 'expired-access', refresh_token: 'expired-refresh',
    user: { id: 'user-refresh', email: 'refresh@example.com' }
  };
  const refreshedSession = {
    access_token: 'fresh-access', refresh_token: 'fresh-refresh',
    user: expiredSession.user
  };
  vm.runInContext(`
    cloudSession = ${JSON.stringify(expiredSession)};
    cloudSessionRefreshPromise = null;
  `, context);
  localStorage.setItem('cartovella_cloud_session', JSON.stringify(expiredSession));
  let refreshRequests = 0;
  context.fetch = async (url, options = {}) => {
    if (String(url).includes('/auth/v1/token?grant_type=refresh_token')) {
      refreshRequests++;
      return { ok: true, status: 200, json: async () => refreshedSession };
    }
    const token = options.headers?.get('Authorization') || '';
    return token.includes('fresh-access')
      ? { ok: true, status: 200, json: async () => [] }
      : { ok: false, status: 401, json: async () => ({ message: 'JWT expired' }) };
  };
  const results = await vm.runInContext(
    'Promise.all([cloudFetch("/test/first"), cloudFetch("/test/second")])',
    context
  );
  assert.equal(refreshRequests, 1);
  assert.ok(results.every(response => response.ok));
  assert.equal(vm.runInContext('cloudSession.access_token', context), 'fresh-access');
  assert.equal(JSON.parse(localStorage.getItem('cartovella_cloud_session')).refresh_token, 'fresh-refresh');

  vm.runInContext(`
    cloudSession = ${JSON.stringify(expiredSession)};
    cloudSessionRefreshPromise = null;
  `, context);
  localStorage.setItem('cartovella_cloud_session', JSON.stringify(refreshedSession));
  refreshRequests = 0;
  const adoptedResponse = await vm.runInContext('cloudFetch("/test/other-tab")', context);
  assert.equal(adoptedResponse.ok, true);
  assert.equal(refreshRequests, 0);
  assert.equal(vm.runInContext('cloudSession.access_token', context), 'fresh-access');
});
await checkAsync('an invalid refresh token clears only the cloud session and prompts reauthentication', async () => {
  const expiredSession = {
    access_token: 'expired-access', refresh_token: 'revoked-refresh',
    user: { id: 'user-revoked', email: 'revoked@example.com' }
  };
  const passportBeforeRefreshFailure = vm.runInContext('JSON.stringify(passportPayload())', context);
  vm.runInContext(`
    cloudSession = ${JSON.stringify(expiredSession)};
    cloudSessionRefreshPromise = null;
  `, context);
  localStorage.setItem('cartovella_cloud_session', JSON.stringify(expiredSession));
  context.fetch = async (url, options = {}) => {
    if (String(url).includes('/auth/v1/token?grant_type=refresh_token')) {
      return {
        ok: false, status: 400,
        json: async () => ({ code: 'refresh_token_not_found' })
      };
    }
    return { ok: false, status: 401, json: async () => ({ message: 'JWT expired' }) };
  };
  assert.equal(await vm.runInContext('loadFromCloud()', context), false);
  assert.equal(vm.runInContext('cloudSession', context), null);
  assert.equal(localStorage.getItem('cartovella_cloud_session'), null);
  assert.match(element('authSyncStatusText').textContent, /reconnection/i);
  assert.match(element('authSyncStatusText').textContent, /local passport was kept/i);
  assert.match(element('authErrorMsg').textContent, /sign in again/i);
  assert.equal(vm.runInContext('JSON.stringify(passportPayload())', context),
    passportBeforeRefreshFailure);
  assert.equal(localStorage.getItem('cartovella_state'), cloudTestStoredPassport);
});
await checkAsync('stalled cloud requests time out with an explicit retry message', async () => {
  const previousFetch = context.fetch;
  const previousSetTimeout = context.setTimeout;
  const previousClearTimeout = context.clearTimeout;
  let receivedAbortedSignal = false;
  context.setTimeout = callback => {
    callback();
    return 1;
  };
  context.clearTimeout = () => {};
  context.fetch = async (url, options = {}) => {
    receivedAbortedSignal = options.signal?.aborted === true;
    throw new Error(`Request stalled: ${url}`);
  };
  try {
    await assert.rejects(
      vm.runInContext('fetchWithCloudTimeout("/test/stalled")', context),
      /timed out after 30 seconds/
    );
    assert.equal(receivedAbortedSignal, true);
  } finally {
    context.fetch = previousFetch;
    context.setTimeout = previousSetTimeout;
    context.clearTimeout = previousClearTimeout;
  }
});
context.fetch = cloudTestFetch;
vm.runInContext(`
  cloudSession = ${JSON.stringify(cloudTestSession)};
  cloudHydrated = ${cloudTestHydrated};
  pendingCloudConflict = ${JSON.stringify(cloudTestPendingConflict)};
  cloudSessionRefreshPromise = null;
`, context);
if (cloudTestStoredSession === null) localStorage.removeItem('cartovella_cloud_session');
else localStorage.setItem('cartovella_cloud_session', cloudTestStoredSession);
const originalCloudUiFunctions = Object.fromEntries([
  'closeHomeModal', 'updateHomeBaseMarker', 'renderParkMarkers', 'drawFogOfWar', 'updateAllUI'
].map(name => [name, context[name]]));
localStorage.removeItem('cartovella_last_signed_out_cloud_account');
await checkAsync('existing cloud passport sign-in hydrates local state', async () => {
  const originalOnboarding = vm.runInContext('JSON.stringify(onboarding)', context);
  const originalOnboardingStorage = localStorage.getItem('cartovella_onboarding_v1');
  const cloudSession = {
    access_token: 'test-access', refresh_token: 'test-refresh',
    user: { id: 'user-test', email: 'traveler@example.com' }
  };
  const passport = {
    version: 2,
    homeBase: { name: 'Cloud Home', lat: 40, lng: -105, radiusKm: travelLedger.homeRadiusKm }
  };
  context.closeHomeModal = () => {};
  context.updateHomeBaseMarker = () => {};
  context.renderParkMarkers = () => {};
  context.drawFogOfWar = () => {};
  vm.runInContext('appReady = Promise.resolve()', context);
  vm.runInContext(`
    AppState.viewOnly = false;
    onboarding = { unlockedAll: false, chosenTools: [] };
    applyPassport(migratePassport({ version: 2 }));
    AppState.homeBase = { name: 'Cloud Home', lat: 40, lng: -105, radiusKm: TravelLedger.homeRadiusKm };
  `, context);
  element('authEmail').value = cloudSession.user.email;
  element('authPassword').value = 'password';
  const requests = [];
  context.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    if (String(url).includes('/auth/v1/token?grant_type=password')) {
      return { ok: true, status: 200, json: async () => cloudSession };
    }
    if (String(url).includes('/rest/v1/cartovella_passports?')) {
      return { ok: true, status: 200, json: async () => [{ passport_data: passport }] };
    }
    throw new Error(`Unexpected cloud request: ${url}`);
  };
  await vm.runInContext('handleLogin()', context);
  assert.equal(requests.length, 2);
  assert.ok(requests[1].url.includes('/rest/v1/cartovella_passports?user_id=eq.user-test'));
  assert.deepEqual(JSON.parse(localStorage.getItem('cartovella_cloud_session')), cloudSession);
  assert.equal(vm.runInContext('AppState.homeBase.name', context), 'Cloud Home');
  assert.equal(vm.runInContext('onboarding.unlockedAll', context), true);
  assert.equal(JSON.parse(localStorage.getItem('cartovella_onboarding_v1')).unlockedAll, true);
  assert.equal(element('authCurrentEmail').textContent, cloudSession.user.email);
  assert.equal(vm.runInContext('cloudHydrated', context), true, element('authSyncStatusText').textContent);
  assert.equal(vm.runInContext('authRequestInProgress', context), false);
  assert.equal(element('appLoadingOverlay').classList.contains('hidden'), true);
  vm.runInContext(`onboarding = JSON.parse(${JSON.stringify(originalOnboarding)})`, context);
  if (originalOnboardingStorage === null) localStorage.removeItem('cartovella_onboarding_v1');
  else localStorage.setItem('cartovella_onboarding_v1', originalOnboardingStorage);
});
await checkAsync('switching cloud accounts keeps the previous passport local until the user chooses', async () => {
  const previousSession = JSON.parse(vm.runInContext('JSON.stringify(cloudSession)', context));
  const previousPassport = vm.runInContext('JSON.stringify(passportPayload())', context);
  const previousProfile = vm.runInContext('JSON.stringify(publicProfile)', context);
  const storageBefore = Object.fromEntries([
    'cartovella_cloud_session', 'cartovella_state', 'cartovella_public_profile',
    'cartovella_last_signed_out_cloud_account', 'cartovella_public_profile_owner'
  ].map(key => [key, localStorage.getItem(key)]));
  const newSession = {
    access_token: 'devon-access', refresh_token: 'devon-refresh',
    user: { id: 'devon-account', email: 'devonoverbey@gmail.com' }
  };
  vm.runInContext(`
    pendingCloudConflict = null;
    cloudHydrated = false;
    AppState.homeBase = { name: 'Taylor Home', lat: 41, lng: -104, radiusKm: TravelLedger.homeRadiusKm };
    AppState.regions = { 'c:Taylorland': 'v' };
    setPublicProfile({
      username: 'taylorswift',
      display_name: 'Taylor Swift in ONE YEAR',
      visibility: 'passport'
    });
  `, context);
  localStorage.setItem('cartovella_last_signed_out_cloud_account', 'taylor-account');
  element('authEmail').value = newSession.user.email;
  element('authPassword').value = 'password';
  const requests = [];
  context.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    if (String(url).includes('/auth/v1/token?grant_type=password')) {
      return { ok: true, status: 200, json: async () => newSession };
    }
    if (String(url).includes('/rest/v1/cartovella_passports?')) {
      return { ok: true, status: 200, json: async () => [] };
    }
    throw new Error(`Unexpected account-switch request: ${url}`);
  };
  try {
    await vm.runInContext('handleLogin()', context);
    assert.equal(requests.length, 2);
    assert.equal(requests.some(request =>
      request.url.includes('/rest/v1/cartovella_passports') && request.options.method === 'POST'), false);
    assert.equal(vm.runInContext('AppState.homeBase.name', context), 'Taylor Home');
    assert.ok(vm.runInContext('pendingCloudConflict', context));
    assert.equal(vm.runInContext('publicProfile.username', context), '');
    assert.match(element('authSyncStatusText').textContent, /another signed-in account/i);
    assert.equal(localStorage.getItem('cartovella_last_signed_out_cloud_account'), 'taylor-account');
  } finally {
    vm.runInContext(`
      cloudSession = ${JSON.stringify(previousSession)};
      cloudHydrated = false;
      pendingCloudConflict = null;
      applyPassport(migratePassport(${previousPassport}));
      publicProfile = normalizePublicProfile(${previousProfile});
      updatePublicProfileSettings();
    `, context);
    for (const [key, value] of Object.entries(storageBefore)) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
    context.fetch = cloudTestFetch;
  }
});
await checkAsync('different local and cloud passports are compared without replacing either copy', async () => {
  const cloudUpdatedAt = '2026-05-14T12:30:00.000Z';
  const localEditedAt = '2026-05-15T09:15:00.000Z';
  const cloudSession = {
    access_token: 'test-access', refresh_token: 'test-refresh',
    user: { id: 'user-conflict', email: 'conflict@example.com' }
  };
  vm.runInContext(`
    cloudSession = ${JSON.stringify(cloudSession)};
    cloudHydrated = false;
    pendingCloudConflict = null;
    AppState.homeBase = { name: 'Local Home', lat: 41, lng: -104, radiusKm: TravelLedger.homeRadiusKm };
    AppState.regions = { 'c:Localland': 'v' };
  `, context);
  localStorage.setItem('cartovella_local_edited_at', localEditedAt);
  localStorage.removeItem('cartovella_cloud_dirty');
  context.fetch = async () => ({
    ok: true, status: 200,
    json: async () => [{
      passport_data: {
        version: 2,
        homeBase: { name: 'Cloud Home', lat: 40, lng: -105, radiusKm: travelLedger.homeRadiusKm },
        regions: { 'c:Cloudland': 'v' }
      },
      updated_at: cloudUpdatedAt
    }]
  });
  assert.equal(await vm.runInContext('loadFromCloud()', context), false);
  assert.equal(vm.runInContext('AppState.homeBase.name', context), 'Local Home');
  assert.equal(vm.runInContext('pendingCloudConflict.cloudPassport.homeBase.name', context), 'Cloud Home');
  assert.match(element('cloudConflictLocalSummary').textContent, /Local Home/);
  assert.match(element('cloudConflictRemoteSummary').textContent, /Cloud Home/);
  assert.match(element('cloudConflictDates').textContent, /Cloud save last updated:/);
  assert.match(element('cloudConflictDates').textContent, /This device last edited:/);
  assert.doesNotMatch(element('cloudConflictDates').textContent, /Unknown/);
  assert.ok(html.indexOf('id="btnKeepCloudPassport"') < html.indexOf('id="btnKeepLocalPassport"'));
  assert.match(html, /btnKeepCloudPassport'\)\.focus\(\)/);
  assert.match(html, /Choose one save to keep\. The other copy will be replaced/);
  assert.match(html, /Keep the cloud account's save/);
  assert.match(html, /Replace the save on this browser with the cloud copy/);
  assert.match(html, /Keep this browser's save/);
  assert.match(html, /Replace the cloud account's copy with this browser's version/);
  const settings = html.slice(html.indexOf('<details id="settingsMenu"'), html.indexOf('</details>'));
  const header = html.slice(html.indexOf('<header'), html.indexOf('<details id="settingsMenu"'));
  assert.ok(settings.includes('id="btnHomeConfig"'));
  assert.ok(settings.includes('Change Home Base'));
  assert.ok(settings.includes('id="btnManualSave"'));
  assert.ok(settings.includes('id="btnShare"'));
  assert.ok(!header.includes('id="btnHomeConfig"'));
  assert.doesNotMatch(html, /headerHometownText/);
  assert.ok(!header.includes('id="btnManualSave"'));
  assert.ok(!header.includes('id="btnShare"'));
  assert.match(html, /id="btnRecenterHome"[^>]*>[\s\S]*Jump to Home Base/);
  assert.match(html, /settingsMenu'\)\.open = false;\s*openHomeModal\(\)/);
  assert.match(html, /id="headerSaveStatus"[^>]*role="status"/);
  assert.match(html, /function updateHeaderSaveStatus\(\)/);
  assert.match(html, /Saved \$\{age\}/);
});
await checkAsync('a clean browser reload accepts the cloud copy without repeating a conflict', async () => {
  const cloudSession = {
    access_token: 'test-access', refresh_token: 'test-refresh',
    user: { id: 'user-clean-reload', email: 'clean-reload@example.com' }
  };
  const cloudUpdatedAt = '2026-05-14T12:30:00.000Z';
  vm.runInContext(`
    cloudSession = ${JSON.stringify(cloudSession)};
    cloudHydrated = false;
    pendingCloudConflict = null;
    AppState.homeBase = { name: 'Old Local Home', lat: 41, lng: -104, radiusKm: TravelLedger.homeRadiusKm };
    AppState.regions = { 'c:Oldland': 'v' };
  `, context);
  localStorage.setItem('cartovella_local_edited_at', '2026-05-15T09:15:00.000Z');
  localStorage.setItem('cartovella_cloud_dirty', 'false');
  context.fetch = async () => ({
    ok: true, status: 200,
    json: async () => [{
      passport_data: {
        version: 2,
        homeBase: { name: 'Cloud Home', lat: 40, lng: -105, radiusKm: travelLedger.homeRadiusKm },
        regions: { 'c:Cloudland': 'v' }
      },
      updated_at: cloudUpdatedAt
    }]
  });
  assert.equal(await vm.runInContext('loadFromCloud()', context), true);
  assert.equal(vm.runInContext('AppState.homeBase.name', context), 'Cloud Home');
  assert.equal(vm.runInContext('pendingCloudConflict', context), null);
  assert.equal(localStorage.getItem('cartovella_cloud_dirty'), 'false');
});
await checkAsync('cloud passport wins when the device has no home base or no progress beyond its home base', async () => {
  const cloudSession = {
    access_token: 'test-access', refresh_token: 'test-refresh',
    user: { id: 'user-cloud-default', email: 'cloud-default@example.com' }
  };
  const cloudPassport = {
    version: 2,
    homeBase: { name: 'Cloud Home', lat: 40, lng: -105, radiusKm: travelLedger.homeRadiusKm },
    regions: { 'c:Cloudland': 'v' }
  };
  vm.runInContext(`cloudSession = ${JSON.stringify(cloudSession)}`, context);
  for (const localPassport of [
    { version: 2, regions: { 'c:Localland': 'v' } },
    { version: 2, homeBase: { name: 'Local Home', lat: 41, lng: -104, radiusKm: travelLedger.homeRadiusKm } }
  ]) {
    vm.runInContext(`
      applyPassport(migratePassport(${JSON.stringify(localPassport)}));
      cloudHydrated = false;
      pendingCloudConflict = null;
    `, context);
    context.fetch = async () => ({
      ok: true, status: 200,
      json: async () => [{ passport_data: cloudPassport, updated_at: '2026-05-14T12:30:00.000Z' }]
    });
    assert.equal(await vm.runInContext('loadFromCloud()', context), true);
    assert.equal(vm.runInContext('AppState.homeBase.name', context), 'Cloud Home');
    assert.equal(vm.runInContext('AppState.regions["c:Cloudland"]', context), 'v');
    assert.equal(vm.runInContext('pendingCloudConflict', context), null);
  }
});
check('cloud hydration restores the tab that matches the loaded mode', () => {
  const cloudHydration = html.slice(
    html.indexOf('function renderLoadedCloudPassport'),
    html.indexOf('async function resolveCloudConflict')
  );
  const modeViewRestore = html.slice(
    html.indexOf('function restoreModeView()'),
    html.indexOf('// Toggle Mode: RPG vs Classic')
  );
  assert.match(cloudHydration, /restoreModeView\(\)/);
  assert.match(modeViewRestore, /switchTab\(AppState\.mode === 'classic' \? 'bucketlist' : 'map'\)/);
});
await checkAsync('choosing the cloud passport replaces local data only after the explicit choice', async () => {
  context.closeHomeModal = () => {};
  context.updateHomeBaseMarker = () => {};
  context.renderParkMarkers = () => {};
  context.drawFogOfWar = () => {};
  context.updateAllUI = () => {};
  await vm.runInContext('resolveCloudConflict(true)', context);
  assert.equal(vm.runInContext('AppState.homeBase.name', context), 'Cloud Home');
  assert.equal(vm.runInContext('pendingCloudConflict', context), null);
  assert.equal(vm.runInContext('cloudHydrated', context), true);
  assert.equal(localStorage.getItem('cartovella_local_edited_at'), '2026-05-14T12:30:00.000Z');
});
await checkAsync('keeping the browser passport explicitly uploads it to resolve a conflict', async () => {
  const cloudSession = {
    access_token: 'test-access', refresh_token: 'test-refresh',
    user: { id: 'user-local-choice', email: 'local-choice@example.com' }
  };
  vm.runInContext(`
    cloudSession = ${JSON.stringify(cloudSession)};
    cloudHydrated = false;
    pendingCloudConflict = {
      cloudPassport: {
        version: 2,
        homeBase: { name: 'Cloud Home', lat: 40, lng: -105, radiusKm: TravelLedger.homeRadiusKm }
      }
    };
    AppState.homeBase = { name: 'Local Home', lat: 41, lng: -104, radiusKm: TravelLedger.homeRadiusKm };
  `, context);
  let uploaded;
  context.fetch = async (url, options = {}) => {
    assert.ok(String(url).endsWith('/rest/v1/cartovella_passports'));
    uploaded = JSON.parse(options.body);
    return { ok: true, status: 201, json: async () => [] };
  };
  await vm.runInContext('resolveCloudConflict(false)', context);
  assert.equal(uploaded.user_id, cloudSession.user.id);
  assert.equal(uploaded.passport_data.homeBase.name, 'Local Home');
  assert.equal(vm.runInContext('pendingCloudConflict', context), null);
  assert.equal(vm.runInContext('cloudHydrated', context), true);
});
await checkAsync('force sync retries cloud loading and displays the underlying load failure', async () => {
  const cloudSession = {
    access_token: 'test-access', refresh_token: 'test-refresh',
    user: { id: 'user-load-error', email: 'load-error@example.com' }
  };
  vm.runInContext(`
    cloudSession = ${JSON.stringify(cloudSession)};
    cloudHydrated = false;
    pendingCloudConflict = null;
  `, context);
  let loadRequests = 0;
  context.fetch = async url => {
    assert.ok(String(url).includes('/rest/v1/cartovella_passports?'));
    loadRequests++;
    return {
      ok: false, status: 404,
      json: async () => ({ message: 'relation does not exist', code: '42P01' })
    };
  };
  await vm.runInContext('handleForceCloudSync()', context);
  assert.equal(loadRequests, 1);
  assert.match(element('authSyncStatusText').textContent, /relation does not exist/);
  assert.equal(vm.runInContext('cloudHydrated', context), false);
});
await checkAsync('first cloud login seeds the namespaced passport row from existing local data', async () => {
  const cloudSession = {
    access_token: 'test-access', refresh_token: 'test-refresh',
    user: { id: 'user-seed', email: 'seed@example.com' }
  };
  vm.runInContext(`
    cloudSession = ${JSON.stringify(cloudSession)};
    cloudHydrated = false;
    AppState.homeBase = { name: 'Local Home', lat: 40, lng: -105, radiusKm: TravelLedger.homeRadiusKm };
  `, context);
  let uploaded;
  context.fetch = async (url, options = {}) => {
    if (String(url).includes('/rest/v1/cartovella_passports?')) {
      return { ok: true, status: 200, json: async () => [] };
    }
    if (String(url).endsWith('/rest/v1/cartovella_passports')) {
      uploaded = JSON.parse(options.body);
      return { ok: true, status: 201, json: async () => [] };
    }
    throw new Error(`Unexpected cloud request: ${url}`);
  };
  assert.equal(await vm.runInContext('loadFromCloud()', context), true);
  assert.equal(uploaded.user_id, cloudSession.user.id);
  assert.equal(uploaded.passport_data.storageFormat, 'encoded-route-polyline-v1');
  assert.equal(uploaded.passport_data.homeBase.name, 'Local Home');
});
await checkAsync('subsequent local saves debounce a compact passport upsert and shared links never sync', async () => {
  const scheduled = new Map();
  let timerId = 0;
  const originalSetTimeout = context.setTimeout;
  context.setTimeout = (callback, delay) => {
    const id = ++timerId;
    scheduled.set(id, { callback, delay });
    return id;
  };
  context.clearTimeout = id => scheduled.delete(id);
  let uploaded;
  let uploadCount = 0;
  context.fetch = async (url, options = {}) => {
    if (String(url).endsWith('/rest/v1/cartovella_passports')) {
      uploadCount++;
      uploaded = JSON.parse(options.body);
      return { ok: true, status: 201, json: async () => [] };
    }
    throw new Error(`Unexpected cloud request: ${url}`);
  };
  vm.runInContext("AppState.regions['c:Testland'] = 'v'; saveState()", context);
  assert.ok(Number.isFinite(Date.parse(localStorage.getItem('cartovella_local_edited_at'))));
  assert.equal(localStorage.getItem('cartovella_cloud_dirty'), 'true');
  const [timer] = scheduled.values();
  assert.equal(timer.delay, 250);
  scheduled.clear();
  await timer.callback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(uploaded.passport_data.storageFormat, 'encoded-route-polyline-v1');
  assert.equal(uploaded.passport_data.regions['c:Testland'], 'v');
  assert.equal(localStorage.getItem('cartovella_cloud_dirty'), 'false');

  vm.runInContext("AppState.regions['c:ManualSave'] = 'v'; saveState()", context);
  assert.equal(localStorage.getItem('cartovella_cloud_dirty'), 'true');
  await element('btnManualSave').handlers.click();
  assert.equal(uploadCount, 2);
  assert.equal(uploaded.passport_data.regions['c:ManualSave'], 'v');
  assert.equal(localStorage.getItem('cartovella_cloud_dirty'), 'false');

  const requestCount = uploadCount;
  vm.runInContext('AppState.viewOnly = true; syncToCloud(false)', context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(uploadCount, requestCount);
  vm.runInContext(`
    AppState.viewOnly = false;
    applyPassport(migratePassport(${cloudTestPassport}));
    cloudSession = ${JSON.stringify(cloudTestSession)};
    cloudHydrated = ${cloudTestHydrated};
  `, context);
  for (const [name, original] of Object.entries(originalCloudUiFunctions)) context[name] = original;
  if (cloudTestStoredPassport === null) localStorage.removeItem('cartovella_state');
  else localStorage.setItem('cartovella_state', cloudTestStoredPassport);
  if (cloudTestStoredSession === null) localStorage.removeItem('cartovella_cloud_session');
  else localStorage.setItem('cartovella_cloud_session', cloudTestStoredSession);
  if (cloudTestStoredDirtyState === null) localStorage.removeItem('cartovella_cloud_dirty');
  else localStorage.setItem('cartovella_cloud_dirty', cloudTestStoredDirtyState);
  context.setTimeout = originalSetTimeout;
});
const recoveredDraftStore = new Map();
const recoveredDraftDatabase = {
  createObjectStore() {},
  transaction() {
    const transaction = {
      objectStore() {
        return {
          put(record) {
            recoveredDraftStore.set(record.id, record);
            queueMicrotask(() => transaction.oncomplete?.());
          },
          get(key) {
            const request = {};
            queueMicrotask(() => {
              request.result = recoveredDraftStore.get(key);
              request.onsuccess?.();
            });
            return request;
          },
          delete(key) {
            recoveredDraftStore.delete(key);
            queueMicrotask(() => transaction.oncomplete?.());
          }
        };
      }
    };
    return transaction;
  }
};
context.indexedDB = {
  open() {
    const request = {};
    queueMicrotask(() => {
      request.result = recoveredDraftDatabase;
      request.onupgradeneeded?.();
      request.onsuccess?.();
    });
    return request;
  }
};
await vm.runInContext('writeExpeditionDraftRecovery({name:"Still going",stops:[{name:"Start"}]})', context);
const persistedDraftRoundTrip = await vm.runInContext('readExpeditionDraftRecovery()', context);
await vm.runInContext('deleteExpeditionDraftRecovery()', context);
check('IndexedDB draft recovery persists, restores, and clears an unfinished trip', () => {
  assert.equal(persistedDraftRoundTrip.name, 'Still going');
  assert.equal(persistedDraftRoundTrip.stops[0].name, 'Start');
  assert.equal(recoveredDraftStore.has('current'), false);
});
const previousIndexedDb = context.indexedDB;
const legacyDraft = { name: 'Old route draft', stops: [{ name: 'Home' }, { name: 'Away' }] };
const draftStores = new Map([['wanderlog-local-recovery', new Map([['current', { id: 'current', draft: legacyDraft }]])]]);
const draftDatabases = new Map();
function draftDatabase(store) {
  return {
    createObjectStore() {},
    close() {},
    transaction() {
      const transaction = {
        objectStore() {
          return {
            put(record) {
              store.set(record.id, record);
              queueMicrotask(() => transaction.oncomplete?.());
            },
            get(key) {
              const request = {};
              queueMicrotask(() => {
                request.result = store.get(key);
                request.onsuccess?.();
              });
              return request;
            },
            delete(key) {
              store.delete(key);
              queueMicrotask(() => transaction.oncomplete?.());
            }
          };
        }
      };
      return transaction;
    }
  };
}
context.indexedDB = {
  async databases() { return [{ name: 'wanderlog-local-recovery' }]; },
  open(name) {
    const request = {};
    queueMicrotask(() => {
      const existing = draftStores.has(name);
      if (!existing) draftStores.set(name, new Map());
      request.result = draftDatabase(draftStores.get(name));
      if (!existing) request.onupgradeneeded?.();
      request.onsuccess?.();
    });
    return request;
  }
};
vm.runInContext('expeditionDraftDbPromise = null', context);
const migratedLegacyDraft = await vm.runInContext('readExpeditionDraftRecovery()', context);
vm.runInContext('expeditionDraftDbPromise = null', context);
context.indexedDB = previousIndexedDb;
check('legacy unfinished trips migrate from the old IndexedDB database to Cartovella recovery', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(migratedLegacyDraft)), legacyDraft);
  assert.equal(draftStores.get('wanderlog-local-recovery').has('current'), false);
  assert.equal(draftStores.get('cartovella-local-recovery').get('current').draft.name, 'Old route draft');
});
const geoJsonTrack = parseRouteFixture(JSON.stringify({
  type: 'FeatureCollection',
  features: [{ type: 'Feature', properties: {}, geometry: {
    type: 'LineString', coordinates: [[-122, 37, 0], [-121.999, 37, 0], [-121.9, 37, 0], [-121, 37, 0]]
  } }]
}), 'imported.geojson').route;
const kmlTrack = parseRouteFixture(
  '<kml><Placemark><LineString><coordinates>-122,37,0 -121,38,0</coordinates></LineString></Placemark></kml>',
  'imported.kml').route;
const gxTrack = parseRouteFixture(
  '<kml><Placemark><gx:Track><gx:coord>-122 37 0</gx:coord><gx:coord>-121 38 0</gx:coord></gx:Track></Placemark></kml>',
  'imported.kml').route;
const denseTrack = parseRouteFixture(JSON.stringify({
  type: 'LineString', coordinates: Array.from({ length: 1000 }, (_, index) => [index * 0.05, 0, 0])
}), 'dense.json').route;
const geoJsonStops = parseRouteFixture(JSON.stringify({
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { name: 'Start Harbor' }, geometry: { type: 'Point', coordinates: [-122.4, 37.8] } },
    { type: 'Feature', properties: { title: 'Mountain Lodge' }, geometry: { type: 'Point', coordinates: [-121.2, 39.1, 1200] } },
    { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [-120.5, 40] } }
  ]
}), 'stops.geojson');
const kmlStops = parseRouteFixture(
  '<kml><Document><Placemark><name>First Stop</name><Point><coordinates>-122.4,37.8,0</coordinates></Point></Placemark>' +
    '<Placemark><name>Second Stop</name><Point><coordinates>-121.2,39.1</coordinates></Point></Placemark></Document></kml>',
  'stops.kml');
const mixedGeoJsonStopsAndTrack = parseRouteFixture(JSON.stringify({
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { name: 'Start' }, geometry: { type: 'Point', coordinates: [-122, 37] } },
    { type: 'Feature', properties: { name: 'Finish' }, geometry: { type: 'Point', coordinates: [-120, 38] } },
    { type: 'Feature', properties: {}, geometry: {
      type: 'LineString', coordinates: [[-122, 37], [-121, 37.5], [-120, 38]]
    } }
  ]
}), 'mixed.geojson');
const mixedKmlStopsAndTrack = parseRouteFixture(
  '<kml><Document><Placemark><name>Start</name><Point><coordinates>-122,37,0</coordinates></Point></Placemark>' +
    '<Placemark><name>Finish</name><Point><coordinates>-120,38,0</coordinates></Point></Placemark>' +
    '<Placemark><LineString><coordinates>-122,37,0 -121,37.5,0 -120,38,0</coordinates></LineString></Placemark></Document></kml>',
  'mixed.kml');
const multiStopGeoJsonTrack = parseRouteFixture(JSON.stringify({
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { name: 'Start' }, geometry: { type: 'Point', coordinates: [-122, 37] } },
    { type: 'Feature', properties: { name: 'Middle' }, geometry: { type: 'Point', coordinates: [-121, 37.5] } },
    { type: 'Feature', properties: { name: 'Finish' }, geometry: { type: 'Point', coordinates: [-120, 38] } },
    { type: 'Feature', properties: {}, geometry: {
      type: 'LineString', coordinates: [[-122, 37], [-121, 37.5], [-120, 38]]
    } }
  ]
}), 'multi-stop.geojson');
check('GeoJSON, KML coordinates and gx:Track import as validated lat/lng tracks and downsample while preserving endpoints', () => {
  assert.deepEqual(geoJsonTrack, [[37, -122], [37, -121.9], [37, -121]]);
  assert.deepEqual(kmlTrack, [[37, -122], [38, -121]]);
  assert.deepEqual(gxTrack, [[37, -122], [38, -121]]);
  assert.equal(denseTrack.length, 350);
  assert.deepEqual(denseTrack[0], [0, 0]);
  assert.deepEqual(denseTrack.at(-1), [0, 49.95]);
  assert.throws(() => parseRouteFixture(JSON.stringify({
    type: 'LineString', coordinates: [[181, 0], [1, 0]]
  }), 'invalid.json'), /longitude/);
});
check('GeoJSON Point features and KML Point placemarks import ordered named stops', () => {
  assert.deepEqual(geoJsonStops, {
    route: null,
    stops: [
      { name: 'Start Harbor', coords: [37.8, -122.4] },
      { name: 'Mountain Lodge', coords: [39.1, -121.2] },
      { name: 'Stop 3', coords: [40, -120.5] }
    ]
  });
  assert.deepEqual(kmlStops, {
    route: null,
    stops: [
      { name: 'First Stop', coords: [37.8, -122.4] },
      { name: 'Second Stop', coords: [39.1, -121.2] }
    ]
  });
  assert.deepEqual(mixedGeoJsonStopsAndTrack, {
    stops: [
      { name: 'Start', coords: [37, -122] },
      { name: 'Finish', coords: [38, -120] }
    ],
    route: [[37, -122], [37.5, -121], [38, -120]],
    routes: [[[37, -122], [37.5, -121], [38, -120]]],
    trackCount: 1
  });
  assert.deepEqual(mixedKmlStopsAndTrack, mixedGeoJsonStopsAndTrack);
  assert.deepEqual(multiStopGeoJsonTrack, {
    stops: [
      { name: 'Start', coords: [37, -122] },
      { name: 'Middle', coords: [37.5, -121] },
      { name: 'Finish', coords: [38, -120] }
    ],
    route: [[37, -122], [37.5, -121], [38, -120]],
    routes: [[[37, -122], [37.5, -121], [38, -120]]],
    trackCount: 1
  });
  const multipleTracks = parseRouteFixture(JSON.stringify({
    type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]], [[2, 2], [3, 3]]]
  }), 'multiple.geojson');
  assert.deepEqual(multipleTracks, {
    stops: [], route: null,
    routes: [[[0, 0], [1, 1]], [[2, 2], [3, 3]]],
    trackCount: 2
  });
});
await checkAsync('GeoJSON imports ordered stops and keeps only endpoint-matched embedded tracks', async () => {
  const originalDraft = JSON.stringify(vm.runInContext('expeditionDraft', context));
  const originalRoutes = JSON.stringify(vm.runInContext('expeditionUploadedRoutes', context));
  const originalPreparedLegs = JSON.stringify(vm.runInContext('expeditionPreparedLegs', context));
  const originalPreparedKey = JSON.stringify(vm.runInContext('expeditionPreparedKey', context));
  const originalPending = vm.runInContext('expeditionPending', context);
  const originalViewOnly = vm.runInContext('AppState.viewOnly', context);
  const originalCrypto = context.crypto;
  const originalConfirm = context.window.confirm;
  const originalUpdateStatus = context.updateUploadedRouteStatus;
  const originalInvalidate = context.invalidateExpeditionRoutes;
  const originalRenderStops = context.renderExpeditionStops;
  const originalPreviewRoutes = context.previewExpeditionRoutes;
  let importStatus = '';
  let uuid = 0;
  const geoJson = JSON.stringify({
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { name: 'Start Harbor' }, geometry: { type: 'Point', coordinates: [-122, 37] } },
      { type: 'Feature', properties: { name: 'Mountain Pass' }, geometry: { type: 'Point', coordinates: [-121, 37.5] } },
      { type: 'Feature', properties: { name: 'Finish Lodge' }, geometry: { type: 'Point', coordinates: [-120, 38] } },
      { type: 'Feature', properties: {}, geometry: {
        type: 'LineString', coordinates: [[-122, 37], [-121, 37.5], [-120, 38]]
      } }
    ]
  });
  const twoStopGeoJson = JSON.stringify({
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { name: 'Start Harbor' }, geometry: { type: 'Point', coordinates: [-122, 37] } },
      { type: 'Feature', properties: { name: 'Finish Lodge' }, geometry: { type: 'Point', coordinates: [-120, 38] } },
      { type: 'Feature', properties: {}, geometry: {
        type: 'LineString', coordinates: [[-122, 37], [-121, 37.5], [-120, 38]]
      } }
    ]
  });
  const input = {
    files: [{ name: 'stops-and-track.geojson', size: geoJson.length, text: async () => geoJson }],
    value: 'selected-file'
  };
  try {
    context.crypto = { randomUUID: () => `import-stop-${++uuid}` };
    context.window.confirm = () => true;
    context.updateUploadedRouteStatus = message => { importStatus = message || ''; };
    context.invalidateExpeditionRoutes = () => {};
    context.renderExpeditionStops = () => {};
    context.previewExpeditionRoutes = async () => {};
    vm.runInContext(`expeditionDraft = []; expeditionUploadedRoutes = [];
      expeditionPreparedLegs = null; expeditionPreparedKey = null; expeditionPending = false;
      AppState.viewOnly = false`, context);
    await context.importExpeditionRoute({ target: input });
    const importedStops = JSON.parse(vm.runInContext('JSON.stringify(expeditionDraft)', context));
    assert.deepEqual(importedStops.map(stop => stop.name), ['Start Harbor', 'Mountain Pass', 'Finish Lodge']);
    assert.ok(importedStops.every(stop => stop.travelMode === 'road'));
    assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(expeditionUploadedRoutes)', context)), []);
    assert.match(importStatus, /3 stops imported/);
    assert.match(importStatus, /Choose a transit type for each leg/);
    assert.match(importStatus, /embedded track skipped/);
    assert.equal(input.value, '');

    vm.runInContext('expeditionDraft = []; expeditionUploadedRoutes = []', context);
    input.files = [{ name: 'two-stops-and-track.geojson', size: twoStopGeoJson.length, text: async () => twoStopGeoJson }];
    input.value = 'selected-file';
    await context.importExpeditionRoute({ target: input });
    const importedRoutes = JSON.parse(vm.runInContext('JSON.stringify(expeditionUploadedRoutes)', context));
    assert.deepEqual(importedRoutes, [[[37, -122], [37.5, -121], [38, -120]]]);
    assert.match(importStatus, /2 stops imported with 1 matching track/);
    assert.equal(vm.runInContext('expeditionDraft[0].travelMode', context), 'road');

    const walkOneKml = `<kml><Document>
      <Placemark><name>Deadhorse, Alaska</name><Point><coordinates>-148.4597191,70.2001996,0</coordinates></Point></Placemark>
      <Placemark><name>Deadhorse, Alaska</name><Point><coordinates>-148.4596106,70.2000611,0</coordinates></Point></Placemark>
      <Placemark><name>Yaviza, Panama</name><Point><coordinates>-77.6916121,8.1578525,0</coordinates></Point></Placemark>
      <Placemark><name>Walk 1</name><LineString><coordinates>-148.4596106,70.2000611,0 -100,40,0 -77.6916121,8.1578525,0</coordinates></LineString></Placemark>
    </Document></kml>`;
    const walkTwoKml = `<kml><Document>
      <Placemark><name>Turbo, Colombia</name><Point><coordinates>-76.7284435,8.0951616,0</coordinates></Point></Placemark>
      <Placemark><name>Ushuaia, Argentina</name><Point><coordinates>-68.303,-54.8019,0</coordinates></Point></Placemark>
      <Placemark><name>Walk 2</name><LineString><coordinates>-76.7284435,8.0951616,0 -75,0,0 -68.303,-54.8019,0</coordinates></LineString></Placemark>
    </Document></kml>`;
    vm.runInContext('expeditionDraft = []; expeditionUploadedRoutes = []', context);
    input.files = [
      { name: 'Walk 1.kml', size: walkOneKml.length, text: async () => walkOneKml },
      { name: 'Walk 2.kml', size: walkTwoKml.length, text: async () => walkTwoKml }
    ];
    await context.importExpeditionRoute({ target: input });
    const importedWalkStops = JSON.parse(vm.runInContext('JSON.stringify(expeditionDraft)', context));
    const savedTracks = JSON.parse(vm.runInContext('JSON.stringify(expeditionUploadedRoutes)', context));
    assert.deepEqual(importedWalkStops.map(stop => stop.name), [
      'Deadhorse, Alaska', 'Yaviza, Panama', 'Turbo, Colombia', 'Ushuaia, Argentina'
    ]);
    assert.equal(savedTracks.length, 2);
    assert.deepEqual(savedTracks[0].at(-1), [8.1578525, -77.6916121]);
    assert.deepEqual(savedTracks[1][0], [8.0951616, -76.7284435]);
    const matchedLegs = JSON.parse(vm.runInContext(
      'JSON.stringify(matchUploadedRoutesToStops(expeditionUploadedRoutes, expeditionDraft).matchedRoutes.map(Boolean))',
      context
    ));
    assert.deepEqual(matchedLegs, [true, false, true], 'the Yaviza–Turbo gap remains a separate leg');
    assert.match(importStatus, /4 stops imported from 2 files with 2 matching tracks/);
    assert.match(importStatus, /1 leg has no uploaded track; choose how to travel that gap in Cartovella/);

    vm.runInContext('expeditionDraft = []; expeditionUploadedRoutes = []', context);
    const firstTrack = {
      type: 'LineString', coordinates: [[-122, 37], [-121.5, 37.25], [-121, 37.5]]
    };
    const secondTrack = {
      type: 'LineString', coordinates: [[-120, 38], [-120.5, 37.75], [-121, 37.5]]
    };
    input.files = [
      { name: 'first-connected.geojson', size: 200, text: async () => JSON.stringify(firstTrack) },
      { name: 'second-connected.geojson', size: 200, text: async () => JSON.stringify(secondTrack) }
    ];
    await context.importExpeditionRoute({ target: input });
    assert.equal(vm.runInContext('expeditionDraft.length', context), 3);
    assert.equal(vm.runInContext('expeditionUploadedRoutes.length', context), 2);
  } finally {
    context.crypto = originalCrypto;
    context.window.confirm = originalConfirm;
    context.updateUploadedRouteStatus = originalUpdateStatus;
    context.invalidateExpeditionRoutes = originalInvalidate;
    context.renderExpeditionStops = originalRenderStops;
    context.previewExpeditionRoutes = originalPreviewRoutes;
    vm.runInContext(`expeditionDraft = JSON.parse(${JSON.stringify(originalDraft)});
      expeditionUploadedRoutes = JSON.parse(${JSON.stringify(originalRoutes)});
      expeditionPreparedLegs = JSON.parse(${JSON.stringify(originalPreparedLegs)});
      expeditionPreparedKey = JSON.parse(${JSON.stringify(originalPreparedKey)});
      expeditionPending = ${originalPending}; AppState.viewOnly = ${originalViewOnly}`, context);
  }
});
check('six icon-only header tabs keep primary navigation clean', () => {
  const navStart = html.indexOf('<nav id="navTabs"');
  const nav = html.slice(navStart, html.indexOf('</nav>', navStart));
  assert.match(nav, /aria-label="Atlas pages"/);
  for (const [id, tab, label, icon] of [
    ['navMap', 'map', 'Explore RPG Map', 'rpgMap'],
    ['navBucketlist', 'bucketlist', 'Checklist &amp; Catalog', 'travelLedger'],
    ['navScratch', 'scratch', 'Scratch Maps', 'scratchMap'],
    ['navTravel', 'travel', 'Travel Log', 'travelLog'],
    ['navExplorer', 'passport', 'Explorer Profile', 'explorerProfile'],
    ['navGuild', 'guild', "Explorers' Guild", 'explorersGuild']
  ]) {
    assert.match(nav, new RegExp(`<button id="${id}"[^>]*data-tab="${tab}"`));
    assert.ok(nav.includes(`data-cartovella-icon="${icon}"`));
    const iconClass = id === 'navTravel' ? 'h-9 w-9 md:h-14 md:w-14' : 'h-6 w-6 md:h-10 md:w-10';
    assert.ok(nav.includes(`data-cartovella-icon="${icon}" data-icon-class="${iconClass}"`));
    assert.match(nav, new RegExp(`data-tooltip="${label}" title="${label}" aria-label="${label}"`));
  }
  assert.equal([...nav.matchAll(/<button\b/g)].length, 6);
  assert.doesNotMatch(nav, /navQuestlines|navAchievements|data-tab="questlines"|data-tab="achievements"/);
  assert.match(html, /\.header-icon::after[\s\S]*content: attr\(data-tooltip\)[\s\S]*transition: opacity 0ms/);
  assert.match(html, /\.header-icon:hover::after,[\s\S]*\.header-icon:focus-visible::after/);
  assert.doesNotMatch(html, /id="atlasSubNav"|id="questsSubNav"|data-primary-tab|primary-nav-button|subnav-button/);
  assert.doesNotMatch(html, /pt-20 md:pt-24|class="[^"]*\bpt-20\b/);

  const originalQuery = context.document.querySelectorAll;
  const originalSaveState = context.saveState;
  const originalState = vm.runInContext("({mode:AppState.mode,tab:AppState.currentTab,viewOnly:AppState.viewOnly,profileOnlyView,guildProfilesLoaded})", context);
  const buttons = ['map', 'bucketlist', 'scratch', 'travel', 'passport', 'guild'].map(tab => ({
    dataset: { tab }, attributes: {}, classList: { toggle() {} },
    setAttribute(name, value) { this.attributes[name] = value; }
  }));
  const pageRenderers = [
    'renderCountyHitboxes', 'renderScratchMap', 'renderBucketListView',
    'renderExpeditionHistory', 'renderPassportView',
    'renderGuildDirectory', 'renderGuildExpeditions'
  ];
  const originalRenderers = pageRenderers.map(name => context[name]);
  context.document.querySelectorAll = selector => selector === '#navTabs [data-tab]'
    ? buttons : originalQuery(selector);
  context.saveState = () => {};
  pageRenderers.forEach(name => { context[name] = () => {}; });
  try {
    vm.runInContext("AppState.mode='classic';AppState.currentTab='scratch';updateHeaderNavigation()", context);
    assert.deepEqual(buttons.map(button => button.attributes['aria-pressed'] === 'true'),
      buttons.map(button => button.dataset.tab === 'scratch'));
    for (const tab of ['map', 'bucketlist', 'scratch', 'travel', 'passport', 'guild']) {
      assert.equal(vm.runInContext(`switchTab('${tab}')`, context), true, `${tab} remains accessible`);
      assert.equal(vm.runInContext('AppState.currentTab', context), tab);
      assert.deepEqual(buttons.map(button => button.attributes['aria-pressed'] === 'true'),
        buttons.map(button => button.dataset.tab === tab), tab);
    }
    vm.runInContext("AppState.mode='classic';switchTab('map')", context);
    assert.equal(vm.runInContext('AppState.mode', context), 'rpg');
    vm.runInContext("switchTab('bucketlist')", context);
    assert.equal(vm.runInContext('AppState.mode', context), 'classic');
  } finally {
    context.document.querySelectorAll = originalQuery;
    context.saveState = originalSaveState;
    pageRenderers.forEach((name, index) => { context[name] = originalRenderers[index]; });
    vm.runInContext(`AppState.mode=${JSON.stringify(originalState.mode)};AppState.currentTab=${JSON.stringify(originalState.tab)};AppState.viewOnly=${originalState.viewOnly};profileOnlyView=${originalState.profileOnlyView};guildProfilesLoaded=${originalState.guildProfilesLoaded};updateHeaderNavigation()`, context);
  }
});
check('primary feature choices unlock by level and can be skipped', () => {
  const originalQuery = context.document.querySelectorAll;
  const originalCalculateStats = context.calculateStats;
  const originalUpdateAllUI = context.updateAllUI;
  const originalFeatureStorage = context.localStorage.getItem('cartovella_onboarding_v1');
  const originalState = vm.runInContext(`({
    homeBase: AppState.homeBase, mode: AppState.mode, currentTab: AppState.currentTab,
    viewOnly: AppState.viewOnly, profileOnlyView, onboarding
  })`, context);
  const hiddenTabs = new Map();
  const buttons = ['map', 'bucketlist', 'scratch', 'travel', 'passport', 'guild'].map(tab => {
    const hidden = new Set();
    hiddenTabs.set(tab, hidden);
    return {
      dataset: { tab }, attributes: {},
      classList: {
        toggle(name, force) { if (force) hidden.add(name); else hidden.delete(name); },
        contains(name) { return hidden.has(name); }
      },
      setAttribute(name, value) { this.attributes[name] = value; }
    };
  });
  context.document.querySelectorAll = selector => selector === '#navTabs [data-tab]'
    ? buttons : originalQuery(selector);
  context.calculateStats = () => ({ level: context.onboardingLevel });
  const visibleTabs = () => buttons.filter(button => !hiddenTabs.get(button.dataset.tab).has('hidden'))
    .map(button => button.dataset.tab);
  try {
    vm.runInContext(`AppState.homeBase=null;AppState.viewOnly=false;profileOnlyView=false;
      onboarding={unlockedAll:false,chosenTools:[]};onboardingLevel=1;updateHeaderNavigation()`, context);
    assert.deepEqual(visibleTabs(), ['map']);
    assert.match(html, /\.header-icon\.hidden[^{]*\{\s*display:\s*none;/,
      'locked header tabs stay hidden even though styles.css loads before the inline .header-icon rule');
    assert.equal(element('toolUnlockModal').classList.contains('hidden'), true);
    assert.equal(element('btnUnlockAllFeatures').classList.contains('hidden'), false);

    vm.runInContext(`AppState.homeBase={name:'Test Citadel'};AppState.mode='rpg';
      AppState.currentTab='map';
      onboarding={unlockedAll:false,chosenTools:[]};onboardingLevel=1;
      updateHeaderNavigation()`, context);
    assert.deepEqual(visibleTabs(), ['map']);
    assert.equal(element('toolUnlockModal').classList.contains('hidden'), false);
    assert.match(html, /Choose a path\. Your class title lasts through Levels 1–2/);
    const pathOptions = element('toolUnlockOptions').innerHTML;
    assert.match(pathOptions, /flex min-h-56 flex-col items-center/);
    assert.match(pathOptions, /whitespace-nowrap text-base font-bold text-\[#fac60b\]/);
    assert.equal([...pathOptions.matchAll(/--phosphor-primary-color:#eba400/g)].length, 3);
    assert.ok(pathOptions.includes('text-[#fac60b]">Wayward Scribe</span>'));
    assert.ok(pathOptions.includes('text-[#eba400]">Travel Log</span>'));
    assert.ok(pathOptions.includes('mt-3 block text-xs leading-5 text-slate-200">Map routes & write trip stories</span>'));
    assert.doesNotMatch(pathOptions, /mt-auto/);
    assert.match(html, /id="toolUnlockOptions" class="grid gap-3 md:grid-cols-3"/);
    assert.match(html, /id="toolUnlockModal"[\s\S]*?class="rpg-panel rpg-panel-gold max-w-3xl/);
    assert.match(pathOptions, /Scratch Maps/);
    assert.match(pathOptions, /Travel Ledger/);
    assert.match(pathOptions, /Travel Log/);

    vm.runInContext(`onboarding.chosenTools=['scratch'];persistOnboarding();updateHeaderNavigation()`, context);
    assert.deepEqual(visibleTabs(), ['map', 'scratch']);
    assert.equal(element('toolUnlockModal').classList.contains('hidden'), true);

    vm.runInContext('onboardingLevel=2;updateHeaderNavigation()', context);
    assert.deepEqual(visibleTabs(), ['map', 'scratch']);
    assert.equal(element('toolUnlockModal').classList.contains('hidden'), false);
    assert.ok(element('toolUnlockOptions').innerHTML.includes('data-feature-tool="bucketlist"'));
    assert.ok(element('toolUnlockOptions').innerHTML.includes('data-feature-tool="travel"'));
    assert.ok(!element('toolUnlockOptions').innerHTML.includes('data-feature-tool="scratch"'));

    vm.runInContext('onboardingLevel=3;updateHeaderNavigation()', context);
    assert.deepEqual(visibleTabs(), ['map', 'bucketlist', 'scratch', 'travel', 'passport']);
    assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(onboarding.chosenTools)', context)),
      ['scratch', 'bucketlist', 'travel']);
    assert.deepEqual(JSON.parse(context.localStorage.getItem('cartovella_onboarding_v1')).chosenTools,
      ['scratch', 'bucketlist', 'travel']);
    assert.equal(element('toolUnlockModal').classList.contains('hidden'), true);
    assert.equal(element('hudActiveQuests').classList.contains('hidden'), false);
    assert.equal(element('btnUnlockAllFeatures').classList.contains('hidden'), false);

    vm.runInContext('onboardingLevel=4;updateHeaderNavigation()', context);
    assert.deepEqual(visibleTabs(), ['map', 'bucketlist', 'scratch', 'travel', 'passport', 'guild']);
    assert.equal(vm.runInContext('onboarding.unlockedAll', context), true);
    assert.equal(JSON.parse(context.localStorage.getItem('cartovella_onboarding_v1')).unlockedAll, true);
    assert.equal(element('btnUnlockAllFeatures').classList.contains('hidden'), true);

    vm.runInContext("onboarding={unlockedAll:false,chosenTools:['scratch']};onboardingLevel=1;updateHeaderNavigation()", context);
    context.updateAllUI = () => context.updateHeaderNavigation();
    element('btnUnlockAllFeatures').handlers.click();
    assert.equal(vm.runInContext('onboarding.unlockedAll', context), true);
    assert.deepEqual(visibleTabs(), ['map', 'bucketlist', 'scratch', 'travel', 'passport', 'guild']);
    assert.equal(JSON.parse(context.localStorage.getItem('cartovella_onboarding_v1')).unlockedAll, true);
    assert.equal(element('btnUnlockAllFeatures').classList.contains('hidden'), true);

    vm.runInContext("onboarding={unlockedAll:false,chosenTools:[]};AppState.viewOnly=true;updateHeaderNavigation()", context);
    assert.equal(vm.runInContext('onboarding.unlockedAll', context), true);
    assert.deepEqual(visibleTabs(), ['map', 'bucketlist', 'scratch', 'travel', 'passport', 'guild']);
    assert.equal(element('btnUnlockAllFeatures').classList.contains('hidden'), true);
  } finally {
    context.document.querySelectorAll = originalQuery;
    context.calculateStats = originalCalculateStats;
    context.updateAllUI = originalUpdateAllUI;
    delete context.onboardingLevel;
    vm.runInContext(`AppState.homeBase=${JSON.stringify(originalState.homeBase)};
      AppState.mode=${JSON.stringify(originalState.mode)};
      AppState.currentTab=${JSON.stringify(originalState.currentTab)};
      AppState.viewOnly=${originalState.viewOnly};
      profileOnlyView=${originalState.profileOnlyView};
      updateHeaderNavigation();
      onboarding=${JSON.stringify(originalState.onboarding)}`, context);
    if (originalFeatureStorage === null) context.localStorage.removeItem('cartovella_onboarding_v1');
    else context.localStorage.setItem('cartovella_onboarding_v1', originalFeatureStorage);
  }
});
check('existing travel progress and read-only passports automatically unlock all primary features', () => {
  const originalPassport = vm.runInContext('JSON.stringify(passportPayload())', context);
  const originalOnboarding = vm.runInContext('JSON.stringify(onboarding)', context);
  const originalViewOnly = vm.runInContext('AppState.viewOnly', context);
  const originalOnboardingStorage = context.localStorage.getItem('cartovella_onboarding_v1');
  try {
    vm.runInContext(`Object.assign(AppState, {
      homeBase:{name:'Home',countyId:'06073'},
      pins:{},regions:{'s:California':'l','c:United States of America':'l'},
      counties:{'06073':'l'},customPois:[],expeditions:[],routes:[],
      nationalParkScratch:{},
      statusOverrides:{pins:{},regions:{},counties:{},nationalParks:{}}
    });
    onboarding={unlockedAll:false,chosenTools:[]}`, context);
    assert.equal(vm.runInContext('hasExistingTravelProgressOnLoad()', context), false);
    vm.runInContext("AppState.pins={'visited-place':'v'}", context);
    assert.equal(vm.runInContext('hasExistingTravelProgressOnLoad()', context), true);
    vm.runInContext(`AppState.pins={};AppState.expeditions=[{
      id:'existing-trip',countyIds:[],parkIds:[],customPoiIds:[],routeCoords:[],routeStops:[]
    }]`, context);
    assert.equal(vm.runInContext('hasExistingTravelProgressOnLoad()', context), true);
    vm.runInContext('AppState.expeditions=[];AppState.customPois=[{status:"w"}]', context);
    assert.equal(vm.runInContext('hasExistingTravelProgressOnLoad()', context), true);
    vm.runInContext(`AppState.customPois=[];AppState.regions={
      'c:United States of America':'v','c:Canada':'v'
    }`, context);
    assert.equal(vm.runInContext('hasExistingTravelProgressOnLoad()', context), true);

    vm.runInContext(`AppState.viewOnly=true;onboarding={unlockedAll:false,chosenTools:[]};
      applyPassport(migratePassport({version:2}))`, context);
    assert.equal(vm.runInContext('onboarding.unlockedAll', context), true);
  } finally {
    vm.runInContext(`Object.assign(AppState,JSON.parse(${JSON.stringify(originalPassport)}));
      AppState.viewOnly=${originalViewOnly};
      onboarding=JSON.parse(${JSON.stringify(originalOnboarding)})`, context);
    if (originalOnboardingStorage === null) context.localStorage.removeItem('cartovella_onboarding_v1');
    else context.localStorage.setItem('cartovella_onboarding_v1', originalOnboardingStorage);
  }
});
check('Miku logo click grants a saved unlock only from the editable Explorer Profile', () => {
  const savedState = vm.runInContext(
    'JSON.stringify({character:AppState.character,currentTab:AppState.currentTab,viewOnly:AppState.viewOnly})',
    context
  );
  const originalFunctions = {
    saveState: context.saveState,
    updateHeaderNavigation: context.updateHeaderNavigation,
    renderPassportView: context.renderPassportView,
    showNotification: context.showNotification
  };
  let saveCalls = 0;
  const notices = [];
  context.saveState = () => { saveCalls++; };
  context.updateHeaderNavigation = () => {};
  context.renderPassportView = () => {};
  context.showNotification = (...args) => notices.push(args);
  try {
    vm.runInContext(`AppState.character=CharacterCreator.normalizeCharacter({});
      AppState.currentTab='map';AppState.viewOnly=false`, context);
    element('btnMikuEasterEgg').handlers.click();
    assert.deepEqual(Array.from(vm.runInContext(
      'AppState.character.unlockedEasterEggs', context
    )), []);
    vm.runInContext("AppState.currentTab='passport';AppState.viewOnly=true", context);
    element('btnMikuEasterEgg').handlers.click();
    assert.deepEqual(Array.from(vm.runInContext(
      'AppState.character.unlockedEasterEggs', context
    )), []);
    vm.runInContext('AppState.viewOnly=false', context);
    element('btnMikuEasterEgg').handlers.click();
    assert.deepEqual(Array.from(vm.runInContext(
      'AppState.character.unlockedEasterEggs', context
    )), ['miku']);
    assert.equal(saveCalls, 1);
    assert.equal(notices[0][0], 'Easter Egg Found');
  } finally {
    context.saveState = originalFunctions.saveState;
    context.updateHeaderNavigation = originalFunctions.updateHeaderNavigation;
    context.renderPassportView = originalFunctions.renderPassportView;
    context.showNotification = originalFunctions.showNotification;
    vm.runInContext(`Object.assign(AppState,JSON.parse(${JSON.stringify(savedState)}));
      updateHeaderNavigation()`, context);
  }
});
check('HUD quest links open the profile and expand the matching quest card', () => {
  const originalQuery = context.document.querySelectorAll;
  const originalSwitchTab = context.switchTab;
  const originalTimeout = context.setTimeout;
  const card = {
    dataset: { questId: 'cascades' },
    open: false,
    scrollIntoView(options) { this.scrollOptions = options; }
  };
  const openedTabs = [];
  context.document.querySelectorAll = selector => selector === '#questsContainer details[data-quest-id]'
    ? [card] : originalQuery(selector);
  context.switchTab = tab => { openedTabs.push(tab); return true; };
  context.setTimeout = callback => { callback(); return 0; };
  try {
    assert.equal(vm.runInContext("openQuestline('cascades')", context), true);
  } finally {
    context.document.querySelectorAll = originalQuery;
    context.switchTab = originalSwitchTab;
    context.setTimeout = originalTimeout;
  }
  assert.deepEqual(openedTabs, ['questlines']);
  assert.equal(card.open, true);
  assert.deepEqual(JSON.parse(JSON.stringify(card.scrollOptions)), {
    behavior: 'smooth', block: 'start'
  });
});
check('all Cartovella icons use only official logo colors and reject invalid names', () => {
  assert.match(vm.runInContext("cartovellaIcon('atlas')", context), /class="h-6 w-6"/);
  const names = [
    'atlas', 'compass', 'journal', 'trophy', 'guild', 'globe', 'citadel', 'checklist', 'map', 'explorer',
    'quest', 'cloud', 'settings', 'share', 'save', 'export', 'import', 'credits', 'info',
    'warning', 'locator', 'lock', 'pin', 'route', 'photo', 'shield',
    'compassRose', 'listChecks', 'path', 'notebook', 'userCircle', 'house',
    'shareFat', 'shareNetwork', 'floppyDisk', 'downloadSimple', 'uploadSimple',
    'cloudCheck', 'cloudSlash', 'cloudWarning', 'cloudX', 'gear', 'mapTrifold'
  ];
  const phosphorNames = new Set([
    'compass', 'journal', 'citadel', 'checklist', 'cloud', 'settings', 'share', 'save', 'export', 'import', 'credits',
    'compassRose', 'listChecks', 'path', 'notebook', 'userCircle', 'house',
    'shareFat', 'shareNetwork', 'floppyDisk', 'downloadSimple', 'uploadSimple',
    'cloudCheck', 'cloudSlash', 'cloudWarning', 'cloudX', 'gear', 'info', 'warning', 'mapTrifold'
  ]);
  const allowedColors = new Set([
    '#eba400', '#fac60b', '#124777', '#36506b', '#f4c98c', '#0c1222'
  ]);
  const usedColors = new Set();
  for (const name of names) {
    const icon = vm.runInContext(`cartovellaIcon('${name}', 'test-icon')`, context);
    if (phosphorNames.has(name)) assert.match(icon, /class="phosphor-icon ph-duotone ph-/);
    else assert.match(icon, /<svg/);
    const colors = [
      ...[...icon.matchAll(/(?:fill|stroke)="(#[0-9a-f]{6})"/gi)].map(match => match[1].toLowerCase()),
      ...(icon.match(/style="color:(#[0-9a-f]{6})"/i) || []).slice(1).map(color => color.toLowerCase()),
      ...[...icon.matchAll(/--phosphor-(?:primary|secondary)-color:(#[0-9a-f]{6})/gi)].map(match => match[1].toLowerCase())
    ];
    assert.ok(colors.length > 0, name);
    colors.forEach(color => {
      assert.ok(allowedColors.has(color), `${name} uses off-palette color ${color}`);
      usedColors.add(color);
    });
  }
  assert.deepEqual([...usedColors].sort(), [...allowedColors].sort());
  for (const iconName of ['quest', 'trophy']) {
    const icon = vm.runInContext(`cartovellaIcon('${iconName}')`, context);
    assert.doesNotMatch(icon, /#(?:124777|36506b|0c1222)/i, `${iconName} should use only gold/parchment tones`);
  }
  const warningIcon = vm.runInContext("cartovellaIcon('warning')", context);
  assert.match(warningIcon, /class="phosphor-icon ph-duotone ph-warning/);
  assert.match(warningIcon, /--phosphor-primary-color:#124777;--phosphor-secondary-color:#fac60b/);
  assert.match(html, /'⚠️': 'warning'/);
  assert.throws(() => vm.runInContext("cartovellaIcon('not-an-icon')", context), /Unknown Cartovella icon/);
});
check('account pill switches between Sign In and Explorer Account while keeping sync status visible', () => {
  const originalCloud = JSON.stringify(vm.runInContext('cloudSession', context));
  const originalProfile = JSON.stringify(vm.runInContext('publicProfile', context));
  const originalViewOnly = vm.runInContext('AppState.viewOnly', context);
  const originalSavedAt = vm.runInContext('lastCloudSavedAt', context);
  const originalStatus = JSON.stringify(vm.runInContext('latestCloudStatusMessage', context));
  const originalFailed = vm.runInContext('latestCloudStatusFailed', context);
  const originalDirty = localStorage.getItem('cartovella_cloud_dirty');
  try {
    vm.runInContext(`
      cloudSession = {access_token:'pill-token',user:{id:'pill-user',email:'devon@example.com'}};
      publicProfile = normalizePublicProfile({username:'devon'});
      AppState.viewOnly = false;
      lastCloudSavedAt = Date.now() - 10000;
      latestCloudStatusMessage = 'Saved to cloud';
      latestCloudStatusFailed = false;
      localStorage.setItem('cartovella_cloud_dirty','false');
      updateAuthUI();
      setCloudStatus('Cloud connected');
      updateHeaderSaveStatus();
    `, context);
    assert.equal(element('btnCloudAuthLabel').textContent, '@devon');
    assert.equal(element('headerAccountAvatar').classList.contains('hidden'), false);
    assert.equal(element('btnCloudAuthIcon').classList.contains('hidden'), true);
    assert.match(element('btnCloudAuth').className, /bg-\[#124777\]/);
    assert.match(element('btnCloudAuth').className, /border-\[#36506b\]/);
    assert.match(element('btnCloudAuth').className, /text-\[#f4c98c\]/);
    assert.equal(element('btnCloudAuth').attributes['aria-label'], 'Explorer Account: @devon');
    assert.equal(element('headerSaveStatus').classList.contains('hidden'), false);
    assert.match(html, /id="headerAccountAvatar" width="24" height="24"/);
    assert.match(html, /CharacterCreator\.renderAvatar\(authButtonAvatar, AppState\.character, \{ portrait: true \}\)/);

    vm.runInContext('cloudSession=null;updateAuthUI()', context);
    assert.equal(element('btnCloudAuthLabel').textContent, 'Sign In');
    assert.equal(element('headerAccountAvatar').classList.contains('hidden'), true);
    assert.equal(element('btnCloudAuthIcon').classList.contains('hidden'), false);
    assert.match(element('btnCloudAuth').className, /bg-\[#fac60b\]/);
    assert.match(element('btnCloudAuth').className, /text-\[#124777\]/);
  } finally {
    vm.runInContext(`
      cloudSession = ${originalCloud};
      publicProfile = normalizePublicProfile(${originalProfile});
      AppState.viewOnly = ${originalViewOnly};
      lastCloudSavedAt = ${originalSavedAt === null ? 'null' : originalSavedAt};
      latestCloudStatusMessage = ${originalStatus};
      latestCloudStatusFailed = ${originalFailed};
      updateAuthUI();
    `, context);
    if (originalDirty === null) localStorage.removeItem('cartovella_cloud_dirty');
    else localStorage.setItem('cartovella_cloud_dirty', originalDirty);
  }
});
check('Cartovella branding uses one subtitle, without a page-like badge, and preserves descriptive SEO metadata', () => {
  const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  assert.ok(header.includes('>CARTOVELLA</h1>'));
  assert.ok(header.includes('>RPG Atlas</p>'));
  assert.ok(!header.includes('>RPG Atlas</span>'));
  assert.ok(!header.includes('TERRA INCOGNITA'));
  assert.ok(!header.includes('A Gamified Fog-of-War Travel Odyssey'));
  assert.ok(html.includes('<title>Cartovella • RPG Atlas &amp; Travel Journal</title>'));
  assert.match(html, /<meta name="description" content="Cartovella is a gamified fog-of-war travel atlas and journal/);
});
check('destination pins default to None, pin filters stay out of the RPG HUD, and the fog toggle is not rendered', () => {
  assert.equal(vm.runInContext('AppState.pinFilter', context), 'none');
  const activeHtml = html.replace(/<!--[\s\S]*?-->/g, '');
  assert.ok(!activeHtml.includes('id="fogToggleCheckbox"'));
  assert.ok(!activeHtml.includes('id="pinFilterBtns"'));
  assert.ok(!activeHtml.includes('Show pins:'));
});
const catalogFixtures = new Map([
  ['./nps-parks.json', snapshot],
  ['./worldwide-national-parks.json', worldwide],
  ['./wikidata-national-parks-query.json', wikidata]
]);
context.fetch = async url => {
  const fixture = catalogFixtures.get(String(url));
  if (!fixture) throw new Error(`Unexpected catalog request: ${url}`);
  return { ok: true, json: async () => fixture };
};
await vm.runInContext('loadNpsCatalog()', context);
await vm.runInContext('loadWorldwideCatalog()', context);
check('app loads the complete snapshot without a player API key', () => {
  assert.equal(vm.runInContext('PARKS.length', context), 405 + internationalParks.length);
  assert.ok(element('npsCatalogStatus').textContent.includes('405 U.S. National Park Service sites'));
});
vm.runInContext("AppState.pins = NpsCatalog.migratePins({ yellowstone: 'v' }); updateHud();", context);
check('dynamic counters and multi-state stats', () => {
  assert.equal(element('hudParksCount').textContent, '1 / 405');
  assert.equal(vm.runInContext('calculateStats().statesCount', context), 3);
  assert.ok(vm.runInContext("ACHIEVEMENTS.find(a => a.id === 'nps').progress(calculateStats()) < ACHIEVEMENTS.find(a => a.id === 'nps').tiers[0].goal(calculateStats())", context));
  assert.equal(vm.runInContext("QUESTLINES.find(q => q.id === 'giants').parkIds.length", context), 3);
});
check('HUD quest tracker ranks incomplete quests and links to Questlines', () => {
  const originalPins = vm.runInContext('JSON.stringify(AppState.pins)', context);
  const originalExpeditions = vm.runInContext('JSON.stringify(AppState.expeditions)', context);
  try {
    vm.runInContext(`
      AppState.pins = {};
      AppState.expeditions = [];
      QUESTLINES.find(quest => quest.id === 'mighty5').parkIds.forEach(id => { AppState.pins[id] = 'v'; });
      QUESTLINES.find(quest => quest.id === 'cascades').parkIds.slice(0, 2).forEach(id => { AppState.pins[id] = 'v'; });
      QUESTLINES.find(quest => quest.id === 'alaska').parkIds.slice(0, 3).forEach(id => { AppState.pins[id] = 'v'; });
      updateHud();
    `, context);

    const tracker = element('hudActiveQuests').innerHTML;
    assert.equal((tracker.match(/<button\b/g) || []).length, 2);
    assert.ok(tracker.indexOf('data-quest-id="cascades"') < tracker.indexOf('data-quest-id="alaska"'));
    assert.ok(!tracker.includes('data-quest-id="mighty5"'));
    assert.ok(tracker.includes('2 / 3'));
    assert.ok(tracker.includes('3 / 5'));
    assert.match(tracker, /data-quest-id="cascades"/);
    assert.match(html, /function openQuestline\(questId\)[\s\S]*?details\.open = true/);

    const questIds = JSON.parse(vm.runInContext('JSON.stringify(QUESTLINES.map(quest => quest.id))', context));
    context.hudCompleteTestStats = {
      questProgress: Object.fromEntries(questIds.map(id => [id, {
        progress: 1, total: 1, complete: true, label: '1 / 1'
      }]))
    };
    vm.runInContext('renderHudActiveQuests(hudCompleteTestStats)', context);
    assert.ok(element('hudActiveQuests').innerHTML.includes('All Quests Complete!'));
    delete context.hudCompleteTestStats;
  } finally {
    context.originalHudPins = originalPins;
    context.originalHudExpeditions = originalExpeditions;
    vm.runInContext(`
      AppState.pins = JSON.parse(originalHudPins);
      AppState.expeditions = JSON.parse(originalHudExpeditions);
      updateHud();
    `, context);
    delete context.originalHudPins;
    delete context.originalHudExpeditions;
  }
});
element('bucketSearch').value = 'national seashore';
vm.runInContext('renderBucketListView()', context);
check('ledger searches official designations', () => {
  assert.ok(element('bucketListGrid').innerHTML.includes('National Seashore'));
  assert.ok(!element('bucketListGrid').innerHTML.includes('National Monument'));
});
check('popup escapes API text and shows metadata', () => {
  const popup = vm.runInContext("createPopupContent({ ...PARKS[0], name: '<img src=x onerror=alert(1)>', desc: '<script>bad</script>' })", context);
  assert.ok(popup.includes('&lt;img'));
  assert.ok(!popup.includes('<script>bad'));
  assert.ok(popup.includes('Official NPS site'));
});
const actualSnapshot = JSON.parse(await readFile(new URL('./nps-parks.json', import.meta.url), 'utf8'));
const actualBiomes = JSON.parse(await readFile(new URL('./ecoregion-mapping.json', import.meta.url), 'utf8'));
context.fetch = async url => ({
  ok: true, json: async () => url.includes('ecoregion-mapping') ? actualBiomes : url.includes('wikidata') ? wikidata : url.includes('worldwide') ? worldwide : actualSnapshot
});
await vm.runInContext('loadNpsCatalog();', context);
await vm.runInContext('loadWorldwideCatalog();', context);
await vm.runInContext('loadBiomeCatalog();', context);
check('published dataset, all legacy targets and real ecoregion mappings load', () => {
  assert.ok(actualSnapshot.total >= 400);
  assert.equal(vm.runInContext('PARKS.length', context), actualSnapshot.total + internationalParks.length);
  assert.equal(vm.runInContext('PARKS.filter(p => p.biomeStatus === "matched").length', context),
    Object.values(actualBiomes.locations).filter(p => p.status === 'matched').length);
  assert.equal(vm.runInContext('PARKS.filter(p => p.biomeStatus === "mapping-outdated").length', context), 0);
  const actualParks = catalog.normalizeParks(actualSnapshot.data);
  for (const code of Object.values(catalog.aliases)) assert.ok(actualParks.some(p => p.id === code), code);
});
vm.runInContext("AppState.pins = NpsCatalog.migratePins({ yellowstone: 'v', everglades: 'v', arches: 'w', drytortugas: 'v' }); updateHud();", context);
check('real visits collect only intersected biomes; wishlist and offshore points do not', () => {
  assert.equal(element('hudParksCount').textContent, `3 / ${actualSnapshot.total}`);
  assert.equal(element('hudBiomesCount').textContent, '2 / 14');
  assert.deepEqual(Array.from(vm.runInContext('calculateStats().biomesSet', context)).sort(), ['14', '5']);
  assert.equal(vm.runInContext('calculateStats().rareBiomesCount', context), 1);
  assert.ok(vm.runInContext("createPopupContent(PARKS.find(p => p.id === 'ever'))", context).includes('Bahamian-Antillean mangroves'));
});
check('Anomaly Seeker progress includes every rare-and-higher achievement rarity', () => {
  const result = vm.runInContext(`(() => {
    const original5 = BIOMES['5'].rarity;
    const original14 = BIOMES['14'].rarity;
    BIOMES['5'].rarity = 'epic';
    BIOMES['14'].rarity = 'mythic';
    statsCache = null;
    const stats = calculateStats();
    const achievement = ACHIEVEMENTS.find(a => a.tiers.some(tier => tier.title === 'Anomaly Seeker'));
    const result = { count: stats.rareBiomesCount, progress: achievement.progress(stats) };
    BIOMES['5'].rarity = original5;
    BIOMES['14'].rarity = original14;
    statsCache = null;
    return result;
  })()`, context);
  assert.equal(result.count, 2);
  assert.equal(result.progress, 2);
  assert.deepEqual(Array.from(vm.runInContext('RARE_OR_HIGHER_RARITIES', context)), ['rare', 'epic', 'legendary', 'mythic']);
});
element('bucketSearch').value = 'south central rockies';
vm.runInContext('renderBucketListView()', context);
check('search finds real ecoregions and displays terrestrial biome labels', () => {
  assert.ok(element('bucketListGrid').innerHTML.includes('Yellowstone'));
  assert.ok(element('bucketListGrid').innerHTML.includes('Temperate Conifer Forests'));
});
vm.runInContext('renderPassportView()', context);
check('Biomédex and rare totals use the 14 real biome types', () => {
  assert.equal(element('biomeCompletionRatio').textContent, '2 / 14 Found');
  const biomedex = element('biomedexContainer').innerHTML;
  assert.equal(element('statRareTotal').textContent, 'of 3 rare+ biomes');
  assert.ok(biomedex.includes("0.23% of Earth's land"));
  assert.ok(biomedex.includes('data-rarity="epic"'));
  assert.ok(biomedex.includes('data-rarity="legendary"'));
  assert.ok(biomedex.includes('--rarity-color:#c084fc'));
  assert.ok(biomedex.includes('--rarity-color:#fbbf24'));
  assert.ok(!biomedex.includes('Subterranean Cavern'));
});
const biomeBadgeImages = vm.runInContext('BIOME_BADGE_IMAGES', context);
assert.equal(Object.keys(biomeBadgeImages).length, 14);
for (const [biomeId, filename] of Object.entries(biomeBadgeImages)) {
  const data = await readFile(new URL(`./assets/biome-badges/${filename}`, import.meta.url));
  assert.equal(data.subarray(1, 4).toString(), 'PNG', `Biome ${biomeId} badge exists and is PNG`);
  assert.equal(data.readUInt32BE(16), 128, `Biome ${biomeId} badge width`);
  assert.equal(data.readUInt32BE(20), 72, `Biome ${biomeId} badge height`);
}
check('Biomédex shows all mapped badge art and dims unreached badges', () => {
  const biomedex = element('biomedexContainer').innerHTML;
  for (const [id, filename] of Object.entries(biomeBadgeImages)) {
    const source = `./assets/biome-badges/${encodeURI(filename)}`;
    assert.ok(biomedex.includes(`data-biome-badge="${id}"`), `Biome ${id} card`);
    assert.ok(biomedex.includes(`src="${source}"`), `Biome ${id} image`);
  }
  assert.equal((biomedex.match(/class="relative mb-3 rounded-xl border biome-badge-frame"/g) || []).length, 14);
  assert.equal((biomedex.match(/data-biome-rarity="/g) || []).length, 14);
  assert.match(biomedex, /data-biome-rarity="epic" style="--rarity-color:#c084fc"/);
  assert.match(biomedex, /data-biome-rarity="legendary" style="--rarity-color:#fbbf24"/);
  assert.equal((biomedex.match(/data-biome-unlocked="true"/g) || []).length, 2);
  assert.equal((biomedex.match(/data-biome-unlocked="false"/g) || []).length, 12);
  assert.equal((biomedex.match(/filter:grayscale\(1\) brightness\(\.35\);opacity:\.65/g) || []).length, 12);
});
check('Rare biome rarity uses a consistent cyan accent', () => {
  assert.ok(html.includes('text-cyan-400'));
  assert.ok(html.includes('rarity-glow-text" data-rarity="rare"'));
  assert.ok(html.includes('id="statRareBiomes" data-rarity="rare"'));
  assert.ok(html.includes('style="--rarity-color: #22d3ee">Rare</span>'));
  assert.equal(vm.runInContext("ACHIEVEMENT_RARITIES.rare.color", context), '#22d3ee');
});
await checkAsync('public summary stats contain compact profile, achievement, and expedition data', async () => {
  const originalAchievementDisclosure = vm.runInContext('achievementDisclosure', context);
  const originalPassport = vm.runInContext('JSON.stringify(passportPayload())', context);
  const originalD3 = context.d3;
  const originalImage = context.Image;
  const originalURL = context.URL;
  const originalBlob = context.Blob;
  const originalXMLSerializer = context.XMLSerializer;
  const originalGlobalRoutesOpen = vm.runInContext('globalRoutesOpen', context);
  const originalGlobalRoutesScope = vm.runInContext('globalRoutesScope', context);
  const originalGlobalRoutesYear = vm.runInContext('globalRoutesYear', context);
  const originalGlobalRoutesAtlasStyle = vm.runInContext('globalRoutesAtlasStyle', context);
  const originalGlobalRoutesZoomBehavior = vm.runInContext('globalRoutesZoomBehavior', context);
  const originalGlobalRoutesVisibleExpeditions = vm.runInContext('globalRoutesVisibleExpeditions', context);
  const originalWorldGeoJson = vm.runInContext('JSON.stringify(worldGeoJson)', context);
  const originalPublicProfile = vm.runInContext('JSON.stringify(publicProfile)', context);
  const originalCacheKey = vm.runInContext('JSON.stringify(publicRouteMapThumbnailCacheKey)', context);
  const originalCachedThumbnail = vm.runInContext('JSON.stringify(publicRouteMapThumbnailCache)', context);
  const originalCreateElement = context.document.createElement;
  const routeInterpolations = [];
  const routeGeometries = [];
  const routeCanvasContext = { drawImage() {} };
  const routeCanvasEncodings = [];
  let serializedRouteMap = '';
  let revokedRouteMapUrl = false;
  const routeMapSvg = element('svgGlobalRoutesMap');
  const originalSvgCloneNode = routeMapSvg.cloneNode;
  routeMapSvg.cloneNode = () => ({
    innerHTML: routeMapSvg.innerHTML,
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; }
  });
  context.d3 = {
    ...d3Geo,
    geoPath(projection) {
      const path = d3Geo.geoPath(projection);
      return geometry => {
        if (geometry?.type === 'LineString') routeGeometries.push(geometry.coordinates);
        return path(geometry);
      };
    },
    geoInterpolate(...points) {
      routeInterpolations.push(points);
      return d3Geo.geoInterpolate(...points);
    },
    select: () => ({
      call(callback, ...args) { callback(this, ...args); return this; },
      select: () => ({ attr() { return this; } })
    }),
    zoom: () => {
      const behavior = () => {};
      behavior.scaleExtent = () => behavior;
      behavior.on = () => behavior;
      return behavior;
    },
    zoomIdentity: { toString: () => 'translate(0,0) scale(1)' },
    zoomTransform: () => ({ toString: () => 'translate(0,0) scale(1)' })
  };
  context.Image = class {
    constructor() { this.naturalWidth = 100; this.naturalHeight = 100; }
    set src(value) {
      this.source = value;
      this.onload();
    }
  };
  context.Blob = class {
    constructor(parts) { this.parts = parts; }
  };
  context.URL = {
    createObjectURL(blob) {
      serializedRouteMap = blob.parts.join('');
      return 'blob:route-map';
    },
    revokeObjectURL(value) {
      revokedRouteMapUrl = value === 'blob:route-map';
    }
  };
  context.XMLSerializer = class {
    serializeToString(svg) {
      return `<svg xmlns="${svg.attributes.xmlns}" width="${svg.attributes.width}" height="${svg.attributes.height}">${svg.innerHTML}</svg>`;
    }
  };
  context.document.createElement = tag => {
    if (tag !== 'canvas') return originalCreateElement(tag);
    return {
      width: 0, height: 0, getContext: () => routeCanvasContext,
      toDataURL(type, quality) {
        routeCanvasEncodings.push({ width: this.width, height: this.height, type, quality });
        return 'data:image/jpeg;base64,dGVzdA==';
      }
    };
  };
  try {
    vm.runInContext('achievementDisclosure = () => ({ completed: null })', context);
    vm.runInContext(`
      AppState.homeBase = { name: 'Cloud Citadel', lat: 45, lng: -121, radiusKm: 24.14 };
      AppState.character = CharacterCreator.normalizeCharacter({});
      AppState.routes = [];
      AppState.expeditions = [{
        id: 'public-trip', name: 'Waterfall Weekend', startDate: '2026-10-01', endDate: '2026-10-02',
        dayTrip: false, reason: 'Chasing waterfalls', transitTags: ['road'],
        countyIds: [], parkIds: [], customPoiIds: [],
        routeCoords: [[45, -121], [45.1, -121.1]],
        routeStops: [
          { kind: 'place', id: 'citadel', name: 'Cloud Citadel', coords: [45, -121] },
          { kind: 'place', id: 'falls', name: 'Spirit Falls', coords: [45.1, -121.1] }
        ],
        journal: 'A memorable public story.',
        publicSharing: { enabled: true, includeDetails: true, includeJournal: true, photoIndexes: [] }
      }, {
        id: 'legacy-public-flight', name: 'Legacy Flight', startDate: '2026-09-01', endDate: '2026-09-02',
        dayTrip: false, reason: '', transitTags: ['flight'],
        countyIds: [], parkIds: [], customPoiIds: [],
        routeCoords: [[40,-120],[41,-121],[42,-122]],
        routeStops: [
          { kind: 'place', id: 'flight-a', name: 'Flight A', coords: [40,-120] },
          { kind: 'place', id: 'flight-b', name: 'Flight B', coords: [41,-121] },
          { kind: 'place', id: 'flight-c', name: 'Flight C', coords: [42,-122] }
        ],
        publicSharing: { enabled: true, includeDetails: true, includeJournal: false, photoIndexes: [] }
      }, {
        id: 'long-road-route', name: 'Long Road Route', startDate: '2025-08-01', endDate: '2025-08-03',
        dayTrip: false, reason: '', transitTags: ['road'],
        countyIds: [], parkIds: [], customPoiIds: [],
        routeCoords: [[34,-118],[40,-105]],
        routeStops: [
          { kind: 'place', id: 'road-start', name: 'Road Start', coords: [34,-118] },
          { kind: 'place', id: 'road-end', name: 'Road End', coords: [40,-105] }
        ],
        routeLegs: [{
          mode: 'road', routeSource: 'uploaded',
          routeCoords: [[34,-118],[36,-116],[39,-112],[40,-105]], countyIds: []
        }],
        publicSharing: { enabled: true, includeDetails: true, includeJournal: false, photoIndexes: [] }
      }, {
        id: 'private-trip', name: 'Private Weekend', startDate: '2026-11-01', endDate: '2026-11-02',
        dayTrip: false, reason: 'Secret destination', transitTags: ['road'],
        countyIds: [], parkIds: [], customPoiIds: [],
        routeCoords: [[10, 10], [11, 11]],
        routeStops: [
          { kind: 'place', id: 'private-a', name: 'Private Start', coords: [10, 10] },
          { kind: 'place', id: 'private-b', name: 'Private Finish', coords: [11, 11] }
        ],
        routeLegs: [{
          mode: 'road', routeSource: 'uploaded',
          routeCoords: [[10, 10], [10.5, 10.5], [11, 11]], countyIds: []
        }]
      }, {
        id: 'story-only', name: 'Hidden story title', startDate: '2026-08-01', endDate: '2026-08-02',
        dayTrip: false, reason: 'Hidden trip details', transitTags: ['rail'],
        countyIds: [], parkIds: [], customPoiIds: [],
        routeCoords: [[20, 20], [21, 21]],
        routeStops: [
          { kind: 'place', id: 'story-a', name: 'Hidden station', coords: [20, 20] },
          { kind: 'place', id: 'story-b', name: 'Hidden town', coords: [21, 21] }
        ],
        journal: 'A story shared without its details.',
        photos: ['data:image/jpeg;base64,YWJjZA=='],
        publicSharing: { enabled: true, includeDetails: false, includeJournal: true, photoIndexes: [0] }
      }];
      worldGeoJson = [];
      publicProfile.visibility = 'profile';
      publicProfile.is_public = true;
      publicRouteMapThumbnailCacheKey = null;
      publicRouteMapThumbnailCache = null;
      globalRoutesOpen = false;
      globalRoutesScope = 'global';
      globalRoutesYear = 'all';
      globalRoutesAtlasStyle = 'midnight';
      publicProfile.routeMapBackground = 'parchment';
      publicProfile.routeMapColor = 'crimson';
    `, context);
    const summary = JSON.parse(JSON.stringify(await vm.runInContext(
      `buildPublicSummaryStats({
        level: 8, xp: 1234, cls: 'Alpine Ranger', titleDesc: 'Trail Finder',
        countriesCount: 3, statesCount: 5, visitedParks: [{}, {}],
        biomesSet: new Set(['5', '6']), clearedPct: 12.5
      })`, context
    )));
    assert.equal(summary.level, 8);
    assert.equal(summary.xp, 1234);
    assert.equal(summary.cls, 'Alpine Ranger');
    assert.equal(summary.homeName, 'Cloud Citadel');
    assert.equal(summary.routeMapBackground, 'parchment');
    assert.equal(summary.routeMapColor, 'crimson');
    assert.equal(summary.character.pet, characterCreator.DEFAULT_CHARACTER.pet);
    assert.equal(summary.countriesCount, 3);
    assert.equal(summary.statesCount, 5);
    assert.equal(summary.parksCount, 2);
    assert.equal(summary.biomesCount, 2);
    assert.equal(summary.totalMiles, vm.runInContext(
      'Math.round(AppState.expeditions.filter(expedition => expedition.publicSharing?.enabled && expedition.publicSharing?.includeDetails).reduce((total, expedition) => total + expeditionDistanceMiles(expedition), 0) * 10) / 10',
      context
    ));
    assert.equal(summary.clearedPct, 12.5);
    assert.equal(summary.totalTrips, 4);
    assert.match(summary.routeMapThumbnail, /^data:image\/jpeg;base64,/);
    assert.deepEqual(routeCanvasEncodings.find(encoding => encoding.width === 640), {
      width: 640, height: 309, type: 'image/jpeg', quality: 0.55
    });
    assert.match(serializedRouteMap, /class="global-route"/);
    assert.match(serializedRouteMap, /class="global-route-stop"/);
    assert.match(serializedRouteMap, /class="global-route-home"/);
    assert.match(serializedRouteMap, /stroke="#f43f5e"/,
      'the saved public route color is used for every route');
    assert.doesNotMatch(serializedRouteMap, /stroke-dasharray="(?:7 5|2 5)"/,
      'public route previews use solid lines regardless of transit mode');
    assert.equal((serializedRouteMap.match(/class="global-route"/g) || []).length, 3,
      'the preview is rasterized from the same complete SVG rendered by the Global Route Map');
    assert.ok(revokedRouteMapUrl, 'the temporary SVG object URL is released');
    assert.ok(routeGeometries.some(coordinates =>
      JSON.stringify(coordinates) === '[[-118,34],[-116,36],[-112,39],[-105,40]]'),
      'the complete long road route, including its intermediate points, is drawn');
    assert.doesNotMatch(serializedRouteMap, /Private Weekend|Private Start|Private Finish/,
      'private trip routes and stop names are excluded from the public map');
    const interpolatedPairs = routeInterpolations.map(points => JSON.stringify(points));
    assert.ok(interpolatedPairs.includes('[[-120,40],[-121,41]]'));
    assert.ok(interpolatedPairs.includes('[[-121,41],[-122,42]]'));
    vm.runInContext("publicProfile.visibility = 'none'; publicProfile.is_public = false", context);
    const privateSummary = JSON.parse(JSON.stringify(await vm.runInContext(
      `buildPublicSummaryStats({
        level: 8, xp: 1234, cls: 'Alpine Ranger', titleDesc: 'Trail Finder',
        countriesCount: 3, statesCount: 5, visitedParks: [{}, {}],
        biomesSet: new Set(['5', '6']), clearedPct: 12.5
      })`,
      context
    )));
    assert.equal(privateSummary.routeMapThumbnail, null, 'private profiles do not publish route previews');
    assert.deepEqual(privateSummary.recentExpeditions, [], 'private profiles publish no expedition posts');
    assert.ok(Array.isArray(summary.topBadges) && summary.topBadges.length <= 4);
    assert.ok(summary.topBadges.every(badge => !Object.hasOwn(badge, 'icon')),
      'public achievement summaries do not serialize emoji icons');
    assert.deepEqual(summary.recentExpeditions[0], {
      id: 'public-trip', name: 'Waterfall Weekend', startDate: '2026-10-01', endDate: '2026-10-02',
      dayTrip: false, reason: 'Chasing waterfalls', journalSnippet: 'A memorable public story.',
      detailsShared: true, journalShared: true, photosShared: false, photos: [],
      distanceMiles: summary.recentExpeditions[0].distanceMiles,
      transitTags: ['road'], stopNames: ['Cloud Citadel', 'Spirit Falls'],
      sharedStops: [
        { kind: 'place', id: 'citadel', name: 'Cloud Citadel', coords: [45, -121] },
        { kind: 'place', id: 'falls', name: 'Spirit Falls', coords: [45.1, -121.1] }
      ]
    });
    const storyOnly = summary.recentExpeditions.find(expedition => expedition.id === 'story-only');
    assert.equal(storyOnly.name, 'Shared expedition');
    assert.equal(storyOnly.detailsShared, false);
    assert.equal(storyOnly.startDate, null);
    assert.equal(storyOnly.reason, '');
    assert.equal(storyOnly.journalShared, true);
    assert.equal(storyOnly.journalSnippet, 'A story shared without its details.');
    assert.equal(storyOnly.photosShared, true);
    assert.deepEqual(storyOnly.photos, ['data:image/jpeg;base64,dGVzdA==']);
    assert.deepEqual(storyOnly.sharedStops, []);
    assert.ok(JSON.stringify(summary).length < 10000, 'profile summary remains lightweight');
  } finally {
    context.achievementDisclosure = originalAchievementDisclosure;
    context.d3 = originalD3;
    context.Image = originalImage;
    context.URL = originalURL;
    context.Blob = originalBlob;
    context.XMLSerializer = originalXMLSerializer;
    context.document.createElement = originalCreateElement;
    routeMapSvg.cloneNode = originalSvgCloneNode;
    vm.runInContext(`
      applyPassport(migratePassport(${originalPassport}));
      worldGeoJson = JSON.parse(${JSON.stringify(originalWorldGeoJson)});
      publicProfile = JSON.parse(${JSON.stringify(originalPublicProfile)});
      publicRouteMapThumbnailCacheKey = JSON.parse(${JSON.stringify(originalCacheKey)});
      publicRouteMapThumbnailCache = JSON.parse(${JSON.stringify(originalCachedThumbnail)});
      globalRoutesOpen = ${originalGlobalRoutesOpen};
      globalRoutesScope = ${JSON.stringify(originalGlobalRoutesScope)};
      globalRoutesYear = ${JSON.stringify(originalGlobalRoutesYear)};
      globalRoutesAtlasStyle = ${JSON.stringify(originalGlobalRoutesAtlasStyle)};
    `, context);
    context.__originalGlobalRoutesZoomBehavior = originalGlobalRoutesZoomBehavior;
    context.__originalGlobalRoutesVisibleExpeditions = originalGlobalRoutesVisibleExpeditions;
    vm.runInContext(`
      globalRoutesZoomBehavior = __originalGlobalRoutesZoomBehavior;
      globalRoutesVisibleExpeditions = __originalGlobalRoutesVisibleExpeditions;
      delete globalThis.__originalGlobalRoutesZoomBehavior;
      delete globalThis.__originalGlobalRoutesVisibleExpeditions;
    `, context);
  }
});
await checkAsync('signup requires a unique username, stores it, and reports username conflicts clearly', async () => {
  const originalFetch = context.fetch;
  const originalSession = JSON.stringify(vm.runInContext('cloudSession', context));
  const originalHydrated = vm.runInContext('cloudHydrated', context);
  const originalViewOnly = vm.runInContext('AppState.viewOnly', context);
  const originalProfile = JSON.stringify(vm.runInContext('publicProfile', context));
  const originalStoredProfile = localStorage.getItem('cartovella_public_profile');
  const originalSignupUsername = element('authSignupUsername').value;
  const originalSignupEmail = element('authSignupEmail').value;
  const originalSignupPassword = element('authSignupPassword').value;
  const originalErrorText = element('authErrorMsg').textContent;
  const originalErrorHidden = element('authErrorMsg').classList.contains('hidden');
  try {
    vm.runInContext('cloudSession = null; cloudHydrated = false; AppState.viewOnly = false', context);
    element('authSignupEmail').value = 'new@example.com';
    element('authSignupPassword').value = 'password123';
    let requests = [];
    context.fetch = async (url, options = {}) => {
      requests.push({ url: String(url), options });
      throw new Error(`Unexpected request: ${url}`);
    };
    element('authSignupUsername').value = 'ab';
    await vm.runInContext('handleSignUp()', context);
    assert.equal(requests.length, 0);
    assert.match(element('authErrorMsg').textContent, /Username must be 3–24/);

    requests = [];
    context.fetch = async (url, options = {}) => {
      requests.push({ url: String(url), options });
      return { ok: true, status: 200, json: async () => [{ user_id: 'existing-user', username: 'devon' }] };
    };
    element('authSignupUsername').value = 'Devon';
    await vm.runInContext('handleSignUp()', context);
    assert.equal(requests.length, 1);
    assert.match(requests[0].url, /username=eq\.devon/);
    assert.equal(element('authSignupUsername').value, 'devon');
    assert.equal(element('authErrorMsg').textContent, 'That username is already taken. Please choose another.');

    requests = [];
    context.fetch = async (url, options = {}) => {
      requests.push({ url: String(url), options });
      if (String(url).includes('/rest/v1/cartovella_public_profiles?')) {
        return { ok: true, status: 200, json: async () => [] };
      }
      if (String(url).includes('/auth/v1/signup')) {
        return {
          ok: true, status: 200,
          json: async () => ({ user: { id: 'new-user', user_metadata: { username: 'newtraveler' } }, session: null })
        };
      }
      throw new Error(`Unexpected request: ${url}`);
    };
    element('authSignupUsername').value = 'NewTraveler';
    await vm.runInContext('handleSignUp()', context);
    const signupRequest = requests.find(request => request.url.includes('/auth/v1/signup'));
    assert.ok(signupRequest);
    assert.equal(JSON.parse(signupRequest.options.body).data.username, 'newtraveler');
    assert.equal(JSON.parse(localStorage.getItem('cartovella_public_profile')).username, 'newtraveler');

    requests = [];
    context.fetch = async (url, options = {}) => {
      requests.push({ url: String(url), options });
      if (String(url).includes('/rest/v1/cartovella_public_profiles?')) {
        return { ok: true, status: 200, json: async () => [] };
      }
      if (String(url).includes('/auth/v1/signup')) {
        return {
          ok: false, status: 409,
          json: async () => ({
            code: '23505',
            message: 'duplicate key value violates unique constraint "cartovella_passports_username_idx"'
          })
        };
      }
      throw new Error(`Unexpected request: ${url}`);
    };
    element('authSignupUsername').value = 'reservedname';
    await vm.runInContext('handleSignUp()', context);
    assert.equal(element('authErrorMsg').textContent, 'That username is already taken. Please choose another.');

    const profileBeforeConflict = JSON.stringify(vm.runInContext('publicProfile', context));
    vm.runInContext(`cloudSession = {
      access_token: 'test-access', refresh_token: 'test-refresh',
      user: { id: 'new-user', email: 'new@example.com' }
    }; cloudHydrated = true`, context);
    element('profileUsername').value = 'privatecollision';
    element('profileDisplayName').value = 'New Traveler';
    element('profileVisibility').value = 'profile';
    element('profileRouteMapBackground').value = 'parchment';
    element('profileRouteMapColor').value = 'emerald';
    context.fetch = async (url, options = {}) => {
      requests.push({ url: String(url), options });
      if (String(url).includes('/rest/v1/cartovella_public_profiles?') && options.method === 'GET') {
        return { ok: true, status: 200, json: async () => [] };
      }
      if (String(url).includes('/rest/v1/cartovella_passports') && options.method === 'POST') {
        return {
          ok: false, status: 409,
          json: async () => ({
            code: '23505',
            message: 'duplicate key value violates unique constraint "cartovella_passports_username_idx"'
          })
        };
      }
      throw new Error(`Unexpected request: ${url}`);
    };
    await vm.runInContext('savePublicProfile()', context);
    assert.equal(element('publicProfileStatus').textContent, 'That username is already taken. Please choose another.');
    assert.equal(JSON.stringify(vm.runInContext('publicProfile', context)), profileBeforeConflict);
    assert.equal(element('profileRouteMapBackground').value,
      vm.runInContext('publicProfile.routeMapBackground', context));
    assert.equal(element('profileRouteMapColor').value,
      vm.runInContext('publicProfile.routeMapColor', context));
  } finally {
    context.fetch = originalFetch;
    vm.runInContext(`cloudSession = ${originalSession}; cloudHydrated = ${originalHydrated}; AppState.viewOnly = ${originalViewOnly}; publicProfile = normalizePublicProfile(${originalProfile}); updatePublicProfileSettings()`, context);
    if (originalStoredProfile === null) localStorage.removeItem('cartovella_public_profile');
    else localStorage.setItem('cartovella_public_profile', originalStoredProfile);
    element('authSignupUsername').value = originalSignupUsername;
    element('authSignupEmail').value = originalSignupEmail;
    element('authSignupPassword').value = originalSignupPassword;
    element('authErrorMsg').textContent = originalErrorText;
    element('authErrorMsg').classList.toggle('hidden', originalErrorHidden);
  }
});
await checkAsync('saving public profile settings never writes to the clipboard', async () => {
  const saved = vm.runInContext(`({ syncToCloud, isUsernameAvailable, cloudSession, viewOnly: AppState.viewOnly,
    profile: JSON.stringify(publicProfile) })`, context);
  const originalNavigator = context.navigator;
  const clipboardWrites = [];
  const originalExecCommand = context.document.execCommand;
  const storedProfile = localStorage.getItem('cartovella_public_profile');
  try {
    context.navigator = { ...(originalNavigator || {}), clipboard: { writeText: async value => clipboardWrites.push(value) } };
    context.document.execCommand = command => { clipboardWrites.push(command); return true; };
    vm.runInContext(`syncToCloud = async () => true; isUsernameAvailable = async () => true;
      cloudSession = { access_token: 'token', user: { id: 'me' } }; AppState.viewOnly = false;`, context);
    element('profileUsername').value = 'quietsaver';
    element('profileDisplayName').value = 'Quiet Saver';
    element('profileVisibility').value = 'profile';
    element('profileRouteMapBackground').value = 'parchment';
    element('profileRouteMapColor').value = 'emerald';
    await vm.runInContext('savePublicProfile()', context);
    assert.equal(element('publicProfileStatus').textContent, 'Profile saved.');
    assert.deepEqual(clipboardWrites, []);
    assert.doesNotMatch(html, /Copy Share Link/);
  } finally {
    context.navigator = originalNavigator;
    context.document.execCommand = originalExecCommand;
    context.savedProfileState = saved;
    vm.runInContext(`syncToCloud = savedProfileState.syncToCloud; isUsernameAvailable = savedProfileState.isUsernameAvailable;
      cloudSession = savedProfileState.cloudSession; AppState.viewOnly = savedProfileState.viewOnly;
      publicProfile = normalizePublicProfile(JSON.parse(savedProfileState.profile)); updatePublicProfileSettings();`, context);
    delete context.savedProfileState;
    if (storedProfile === null) localStorage.removeItem('cartovella_public_profile');
    else localStorage.setItem('cartovella_public_profile', storedProfile);
  }
});
await checkAsync('Explorers’ Guild renders mocked public profiles and expedition stories', async () => {
  const originalFetch = context.fetch;
  const originalQuerySelectorAll = context.document.querySelectorAll;
  const originalDrawGuildAvatar = context.CharacterCreator.drawGuildAvatar;
  const originalProfiles = vm.runInContext('JSON.stringify(guildProfiles)', context);
  const originalProfilesLoaded = vm.runInContext('guildProfilesLoaded', context);
  const originalCurrentTab = vm.runInContext('AppState.currentTab', context);
  const stageRenders = [];
  const profiles = [{
    username: 'devon', display_name: 'Devon · Alpine Ranger', profile_visibility: 'passport', updated_at: '2026-10-26T12:00:00Z',
    summary_stats: {
      level: 18, cls: 'Alpine Ranger', homeName: 'Cloud Citadel', countriesCount: 3,
      statesCount: 5, parksCount: 12, biomesCount: 4, totalMiles: 12345.6, totalTrips: 8, clearedPct: 2.4,
      character: { pet: 'pet_fox', background: 'bg_yosemite' },
      routeMapThumbnail: 'data:image/jpeg;base64,YWJjZA==',
      topBadges: [{ title: 'Grand Voyager', rarity: 'epic' }],
      recentExpeditions: [{
        id: 'guild-trip', name: 'Spirit Falls Weekend', startDate: '2026-10-20', endDate: '2026-10-21',
        dayTrip: false, reason: 'A long-planned hike', journalShared: true,
        journalSnippet: 'The falls were roaring.', detailsShared: true,
        photosShared: true, photos: ['data:image/jpeg;base64,YWJjZA=='], distanceMiles: 42.5,
        transitTags: ['road'], stopNames: ['Trailhead', 'Spirit Falls'],
        sharedStops: [
          { kind: 'park', id: 'yell', name: 'Yellowstone', coords: [44.6, -110.5] },
          { kind: 'place', id: 'invalid', name: 'Invalid coordinate', coords: [91, 0] }
        ]
      }]
    }
  }];
  const canvases = profiles.flatMap(profile => [
    { width: 96, height: 96, dataset: { guildAvatar: profile.username, guildAvatarSize: '96' } },
    { width: 64, height: 64, dataset: { guildAvatar: profile.username, guildAvatarSize: '64' } }
  ]);
  let requests = 0;
  context.fetch = async url => {
    requests++;
    assert.match(String(url), /cartovella_public_profiles/);
    assert.match(String(url), /limit=500/);
    return { ok: true, status: 200, json: async () => profiles };
  };
  context.document.querySelectorAll = selector =>
    selector === '#tabContent-guild canvas[data-guild-avatar]' ? canvases : [];
  context.CharacterCreator.drawGuildAvatar = (canvas, character) => stageRenders.push({
    username: canvas.dataset.guildAvatar, width: canvas.width, height: canvas.height,
    pet: character.pet, background: character.background
  });
  try {
    vm.runInContext('guildProfiles = []; guildProfilesLoaded = true; guildProfilesLoadPromise = null;', context);
    vm.runInContext('switchTab("guild")', context);
    await vm.runInContext('guildProfilesLoadPromise', context);
    assert.equal(requests, 1);
    vm.runInContext('switchTab("guild")', context);
    await vm.runInContext('guildProfilesLoadPromise', context);
    assert.equal(requests, 2, 'opening the Guild tab again refreshes the directory');
    assert.match(element('guildExplorersGrid').innerHTML, /@devon/);
    assert.match(element('guildExplorersGrid').innerHTML, /Cloud Citadel/);
    assert.match(element('guildExplorersGrid').innerHTML, /">Miles <b/);
    assert.match(element('guildExplorersGrid').innerHTML, /12,345\.6 mi/);
    assert.match(element('guildExplorersGrid').innerHTML, /Shared trips/);
    assert.match(element('guildExplorersGrid').innerHTML, /assets\/achievements\/grand-voyager\.png/);
    assert.doesNotMatch(element('guildExplorersGrid').innerHTML, /🏕️/);
    const unsyncedCard = vm.runInContext(
      `renderGuildExplorerCard({username:'legacy',summary_stats:{}})`, context
    );
    assert.match(unsyncedCard, /Miles[\s\S]*Not synced/);
    assert.match(element('guildExplorersGrid').innerHTML, /Grand Voyager/);
    assert.match(element('guildExplorersGrid').innerHTML, /data:image\/jpeg;base64,YWJjZA==/);
    assert.match(element('guildExplorersGrid').innerHTML, /Route map preview for @devon/);
    assert.match(element('guildExplorersGrid').innerHTML, /canvas width="96" height="96"[^>]*data-guild-avatar-size="96"[^>]*class="guild-avatar h-16 w-16 shrink-0 rounded-full/);
    assert.match(html, /\.guild-avatar\s*\{\s*image-rendering:\s*pixelated;\s*aspect-ratio:\s*1;/);
    assert.match(html, /id="btnGuildDispatchesView"[^>]*>Travels<\/button>/);
    element('btnGuildDispatchesView').handlers.click();
    assert.equal(element('guildDispatchesView').classList.contains('hidden'), false);
    assert.equal(element('guildExploreView').classList.contains('hidden'), true);
    assert.equal(element('btnGuildDispatchesView').attributes['aria-selected'], 'true');
    element('btnGuildExploreView').handlers.click();
    assert.equal(element('guildDispatchesView').classList.contains('hidden'), true);
    assert.equal(element('guildExploreView').classList.contains('hidden'), false);
    assert.match(element('guildExpeditionsFeed').innerHTML, /Spirit Falls Weekend/);
    assert.match(element('guildExpeditionsFeed').innerHTML, /Shared Route Atlas/);
    assert.match(element('guildExpeditionsFeed').innerHTML, /Every trip with route details this explorer chose to share/);
    assert.match(element('guildExpeditionsFeed').innerHTML, /All publicly shared routes for @devon/);
    assert.match(element('guildExpeditionsFeed').innerHTML, /The falls were roaring/);
    assert.match(element('guildExpeditionsFeed').innerHTML, /data:image\/jpeg;base64,YWJjZA==/);
    assert.match(element('guildExpeditionsFeed').innerHTML, /data-guild-open-travel="devon"/);
    assert.match(element('guildExpeditionsFeed').innerHTML, /data-guild-wishlist-stop/);
    assert.match(element('guildExpeditionsFeed').innerHTML, /aria-label="Add Yellowstone to Wishlist"/);
    assert.match(element('guildExpeditionsFeed').innerHTML, /Stops &amp; Wishlist/);
    assert.match(element('guildExpeditionsFeed').innerHTML, /<details[\s\S]*?Route:/);
    assert.equal((element('guildExpeditionsFeed').innerHTML.match(/data-guild-wishlist-stop/g) || []).length, 1);
    assert.match(element('guildExpeditionsFeed').innerHTML, /guild-avatar h-16 w-16 shrink-0 rounded-full/);
    const privateDetailsPost = vm.runInContext(`renderPublicExpeditionSummary(
      {username:'devon',summary_stats:{}},
      {id:'private-post',detailsShared:false,name:'Secret trip',reason:'Secret reason',
        startDate:'2026-01-01',stopNames:['Secret stop'],journalSnippet:'Public story'}
    )`, context);
    assert.match(privateDetailsPost, /Shared expedition/);
    assert.doesNotMatch(privateDetailsPost, /Public story|Secret trip|Secret reason|Secret stop|data-guild-open-travel|data-guild-wishlist-stop/);
    const duplicateStopsPost = vm.runInContext(`renderPublicExpeditionSummary(
      {username:'devon',summary_stats:{}},
      {id:'duplicate-stops',detailsShared:true,stopNames:['Murrieta','Murrieta'],
        sharedStops:[
          {kind:'place',id:'murrieta-outbound',name:'Murrieta, California',coords:[33.5539,-117.2139]},
          {kind:'place',id:'murrieta-return',name:'Murrieta, California',coords:[33.5539,-117.2139]}
        ]}
    )`, context);
    assert.equal((duplicateStopsPost.match(/data-guild-wishlist-stop/g) || []).length, 1);
    assert.match(duplicateStopsPost, /aria-label="Add Murrieta, California to Wishlist"/);
    const journalOnlyPost = vm.runInContext(`renderPublicExpeditionSummary(
      {username:'devon',summary_stats:{}},
      {id:'story-post',detailsShared:false,journalShared:true,journalSnippet:'Explicitly shared story',
        photos:['data:image/jpeg;base64,YWJjZA=='],photosShared:false,
        sharedStops:[{name:'Private coordinate',coords:[10,10]}]}
    )`, context);
    assert.match(journalOnlyPost, /Explicitly shared story/);
    assert.doesNotMatch(journalOnlyPost, /Private coordinate|data-guild-wishlist-stop|data:image\/jpeg;base64/);
    assert.ok(stageRenders.length >= 2);
    assert.ok(stageRenders.every(render =>
      render.width >= 64 && render.height >= 64 && render.background === 'bg_yosemite'));
    assert.equal(element('guildStatus').textContent, '1 public explorer loaded.');
  } finally {
    context.fetch = originalFetch;
    context.document.querySelectorAll = originalQuerySelectorAll;
    context.CharacterCreator.drawGuildAvatar = originalDrawGuildAvatar;
    vm.runInContext(`
      guildProfiles = JSON.parse(${JSON.stringify(originalProfiles)});
      guildProfilesLoaded = ${originalProfilesLoaded};
      guildProfilesLoadPromise = null;
      AppState.currentTab = ${JSON.stringify(originalCurrentTab)};
    `, context);
  }
});
await checkAsync('Explorers’ Guild paginates all public profiles', async () => {
  const originalFetch = context.fetch;
  const originalRenderDirectory = context.renderGuildDirectory;
  const originalRenderExpeditions = context.renderGuildExpeditions;
  const originalProfiles = vm.runInContext('JSON.stringify(guildProfiles)', context);
  const originalStatus = element('guildStatus').textContent;
  const requests = [];
  context.fetch = async url => {
    requests.push(String(url));
    const offset = Number(new URL(url).searchParams.get('offset'));
    const page = offset === 0
      ? Array.from({ length: 500 }, (_, index) => ({
        username: `explorer${index}`, profile_visibility: 'profile', summary_stats: {}
      }))
      : [{ username: 'explorer500', profile_visibility: 'passport', summary_stats: {} }];
    return { ok: true, status: 200, json: async () => page };
  };
  try {
    vm.runInContext(`
      renderGuildDirectory = () => {};
      renderGuildExpeditions = () => {};
      guildProfilesLoadPromise = null;
    `, context);
    await vm.runInContext('loadGuildProfiles()', context);
    assert.deepEqual(requests.map(url => new URL(url).searchParams.get('offset')), ['0', '500']);
    assert.equal(vm.runInContext('guildProfiles.length', context), 501);
    assert.equal(element('guildStatus').textContent, '501 public explorers loaded.');
  } finally {
    context.fetch = originalFetch;
    context.renderGuildDirectory = originalRenderDirectory;
    context.renderGuildExpeditions = originalRenderExpeditions;
    element('guildStatus').textContent = originalStatus;
    vm.runInContext(`
      guildProfiles = JSON.parse(${JSON.stringify(originalProfiles)});
      guildProfilesLoadPromise = null;
    `, context);
  }
});
await checkAsync('shared Guild stops can be saved to the Wishlist only with valid coordinates', async () => {
  const originalSetPinStatus = context.setPinStatus;
  const originalShowNotification = context.showNotification;
  const originalOverride = vm.runInContext('AppState.statusOverrides.pins.yell', context);
  try {
    vm.runInContext(`
      AppState.statusOverrides.pins.yell = 'un';
      guildWishlistTestCalls = [];
      setPinStatus = (...args) => guildWishlistTestCalls.push(args);
      showNotification = () => {};
    `, context);
    await vm.runInContext(`saveGuildStopToWishlist({
      dataset: { stopName: 'Yellowstone', stopLat: '44.6', stopLng: '-110.5',
        stopKind: 'park', stopId: 'yell' }
    })`, context);
    assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('guildWishlistTestCalls', context))), [['yell', 'w']]);
    await assert.rejects(vm.runInContext(`saveGuildStopToWishlist({
      dataset: { stopName: 'Invalid', stopLat: '91', stopLng: '0',
        stopKind: 'place', stopId: '' }
    })`, context), /valid coordinates/);
  } finally {
    context.setPinStatus = originalSetPinStatus;
    context.showNotification = originalShowNotification;
    vm.runInContext(originalOverride === undefined
      ? 'delete AppState.statusOverrides.pins.yell'
      : `AppState.statusOverrides.pins.yell = ${JSON.stringify(originalOverride)}`, context);
  }
});
await checkAsync('leaving a public Atlas restores a large IndexedDB passport and stays read-only if it cannot', async () => {
  const saved = vm.runInContext(`({ read: readPassportFromIndexedDb, passport: JSON.stringify(passportPayload()),
    viewOnly: AppState.viewOnly, active: activePublicAtlasUsername, tab: AppState.currentTab })`, context);
  const backend = localStorage.getItem('cartovella_state_backend');
  try {
    localStorage.setItem('cartovella_state_backend', 'indexeddb');
    context.largeLocalPassport = JSON.stringify({ version: 2, pins: { yose: 'v' }, homeBase: null });
    vm.runInContext(`readPassportFromIndexedDb = async () => largeLocalPassport;
      applyPassport(migratePassport({ version: 2, pins: { zion: 'w' } }));
      AppState.viewOnly = true; activePublicAtlasUsername = 'someone-else';`, context);
    assert.equal(await vm.runInContext('returnToMyAtlas()', context), true);
    assert.equal(vm.runInContext('AppState.pins.yose', context), 'v');
    assert.equal(vm.runInContext('AppState.pins.zion', context), undefined);
    assert.equal(vm.runInContext('AppState.viewOnly', context), false);

    vm.runInContext(`readPassportFromIndexedDb = async () => null;
      applyPassport(migratePassport({ version: 2, pins: { zion: 'w' } }));
      AppState.viewOnly = true; activePublicAtlasUsername = 'someone-else';`, context);
    assert.equal(await vm.runInContext('returnToMyAtlas()', context), false);
    assert.equal(vm.runInContext('AppState.viewOnly', context), true, 'an unreadable large passport is never replaced');
    assert.equal(vm.runInContext('AppState.pins.zion', context), 'w');
  } finally {
    if (backend === null) localStorage.removeItem('cartovella_state_backend');
    else localStorage.setItem('cartovella_state_backend', backend);
    context.savedReturnState = saved;
    vm.runInContext(`readPassportFromIndexedDb = savedReturnState.read;
      applyPassport(migratePassport(JSON.parse(savedReturnState.passport)));
      AppState.viewOnly = savedReturnState.viewOnly; activePublicAtlasUsername = savedReturnState.active;
      AppState.currentTab = savedReturnState.tab;`, context);
    delete context.savedReturnState;
    delete context.largeLocalPassport;
  }
});
await checkAsync('clean ?u links load a read-only public Atlas without changing the local passport', async () => {
  const originalFetch = context.fetch;
  const originalLocation = context.window.location;
  const originalHistory = context.window.history;
  const names = ['preparePassportGeography', 'syncDerivedState', 'closeHomeModal',
    'updateHomeBaseMarker', 'renderParkMarkers', 'drawFogOfWar', 'updateAllUI', 'switchTab'];
  const originalFunctions = Object.fromEntries(names.map(name => [name, context[name]]));
  const originalLocal = localStorage.getItem('cartovella_state');
  const originalPassport = vm.runInContext('JSON.stringify(passportPayload())', context);
  const localPassport = JSON.stringify({
    version: 2,
    homeBase: { name: 'My Local Citadel', lat: 40, lng: -105, radiusKm: travelLedger.homeRadiusKm }
  });
  localStorage.setItem('cartovella_state', localPassport);
  context.window.location = {
    href: 'https://cartovella.example/cartovella/?u=devon',
    origin: 'https://cartovella.example',
    pathname: '/cartovella/',
    search: '?u=devon',
    hash: ''
  };
  context.window.history = { replaceState() {} };
  context.fetch = async url => {
    assert.match(String(url), /cartovella_public_profiles\?username=eq\.devon/);
    return {
      ok: true, status: 200,
      json: async () => [{
        username: 'devon', display_name: 'Devon · Alpine Ranger',
        public_passport_data: {
          version: 2,
          homeBase: { name: 'Devon Cloud Citadel', lat: 45, lng: -121, radiusKm: travelLedger.homeRadiusKm }
        },
        summary_stats: { cls: 'Alpine Ranger' }
      }]
    };
  };
  context.preparePassportGeography = async () => {};
  context.syncDerivedState = () => {};
  context.closeHomeModal = () => {};
  context.updateHomeBaseMarker = () => {};
  context.renderParkMarkers = () => {};
  context.drawFogOfWar = () => {};
  context.updateAllUI = () => {};
  context.switchTab = () => {};
  try {
    assert.equal(vm.runInContext('beginPublicAtlasView()', context), 'devon');
    assert.equal(vm.runInContext('AppState.viewOnly', context), true);
    assert.equal(await vm.runInContext('loadPublicAtlas("devon")', context), true);
    assert.equal(vm.runInContext('AppState.homeBase.name', context), 'Devon Cloud Citadel');
    assert.equal(vm.runInContext('AppState.viewOnly', context), true);
    assert.match(element('viewingPublicAtlasMessage').textContent, /Viewing @devon's Public Atlas/);
    assert.equal(element('viewingPublicAtlasBanner').classList.contains('hidden'), false);
    assert.equal(localStorage.getItem('cartovella_state'), localPassport);
    context.fetch = async () => ({ ok: false, status: 404 });
    assert.equal(await vm.runInContext('loadPublicAtlas("missing")', context), false);
    assert.equal(vm.runInContext('activePublicAtlasUsername', context), null);
    assert.equal(vm.runInContext('AppState.viewOnly', context), false);
    assert.equal(vm.runInContext('AppState.homeBase.name', context), 'My Local Citadel');
    assert.equal(element('viewingPublicAtlasBanner').classList.contains('hidden'), true);
  } finally {
    context.fetch = originalFetch;
    context.window.location = originalLocation;
    context.window.history = originalHistory;
    names.forEach(name => { context[name] = originalFunctions[name]; });
    localStorage.setItem('cartovella_state', originalLocal ?? '');
    if (originalLocal === null) localStorage.removeItem('cartovella_state');
    vm.runInContext(`applyPassport(migratePassport(${originalPassport}));
      activePublicAtlasUsername = null; AppState.viewOnly = false`, context);
  }
});
await checkAsync('Explorer-card links expose only the card and shared posts, then restore the local Guild state', async () => {
  const originalFetch = context.fetch;
  const originalLocation = context.window.location;
  const originalHistory = context.window.history;
  const names = ['updatePublicAtlasUrl', 'updateAllUI', 'syncDerivedState', 'closeHomeModal',
    'updateHomeBaseMarker', 'renderParkMarkers', 'drawFogOfWar', 'renderGuildDirectory', 'renderGuildExpeditions'];
  const originalFunctions = Object.fromEntries(names.map(name => [name, context[name]]));
  const originalLocal = localStorage.getItem('cartovella_state');
  const originalPassport = vm.runInContext('JSON.stringify(passportPayload())', context);
  const originalProfiles = vm.runInContext('JSON.stringify(guildProfiles)', context);
  const originalLoaded = vm.runInContext('guildProfilesLoaded', context);
  const originalCurrentTab = vm.runInContext('AppState.currentTab', context);
  const originalReturnTab = vm.runInContext('localAtlasReturnTab', context);
  const originalSearch = element('guildSearchInput').value;
  const originalOnlyView = vm.runInContext('profileOnlyView', context);
  const localPassport = JSON.stringify({
    version: 2,
    homeBase: { name: 'My Local Citadel', lat: 40, lng: -105, radiusKm: travelLedger.homeRadiusKm }
  });
  localStorage.setItem('cartovella_state', localPassport);
  context.window.location = {
    href: 'https://cartovella.example/cartovella/?u=trailfriend',
    origin: 'https://cartovella.example',
    pathname: '/cartovella/',
    search: '?u=trailfriend',
    hash: ''
  };
  context.window.history = { replaceState() {} };
  context.updatePublicAtlasUrl = () => {};
  context.updateAllUI = () => {};
  context.syncDerivedState = () => {};
  context.closeHomeModal = () => {};
  context.updateHomeBaseMarker = () => {};
  context.renderParkMarkers = () => {};
  context.drawFogOfWar = () => {};
  context.renderGuildDirectory = () => {};
  context.renderGuildExpeditions = () => {};
  context.fetch = async url => {
    assert.match(String(url), /profile_visibility,updated_at,public_passport_data,summary_stats/);
    return {
      ok: true, status: 200,
      json: async () => [{
        username: 'trailfriend', display_name: 'Trail Friend', profile_visibility: 'profile',
        public_passport_data: null,
        summary_stats: {
          totalTrips: 2,
          recentExpeditions: [{
            id: 'public-story', name: 'A shared trip', detailsShared: true,
            startDate: '2026-10-01', photos: [], stopNames: []
          }]
        }
      }]
    };
  };
  vm.runInContext(`activePublicAtlasUsername = null; profileOnlyView = false;
    guildStateBeforeProfileView = null; AppState.viewOnly = false; AppState.currentTab = 'guild';
    localAtlasReturnTab = 'guild'; guildProfiles = [{username:'local-explorer'}];
    guildProfilesLoaded = true`, context);
  element('guildSearchInput').value = 'local query';
  try {
    assert.equal(await vm.runInContext('loadPublicAtlas("trailfriend")', context), true);
    assert.equal(vm.runInContext('profileOnlyView', context), true);
    assert.equal(vm.runInContext('AppState.viewOnly', context), true);
    assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(guildProfiles.map(profile => profile.username))', context)), ['trailfriend']);
    assert.equal(element('guildSearchLabel').classList.contains('hidden'), true);
    assert.equal(element('guildDirectoryActions').classList.contains('hidden'), true);
    assert.match(element('viewingPublicAtlasMessage').textContent, /Explorer Profile/);
    vm.runInContext("switchTab('map')", context);
    assert.equal(vm.runInContext('AppState.currentTab', context), 'guild');
    const card = vm.runInContext(`renderGuildExplorerCard({
      username:'trailfriend',visibility:'profile',summary_stats:{totalTrips:2}
    })`, context);
    assert.match(card, /Shared trips/);
    assert.doesNotMatch(card, /data-guild-explore/);
    const post = vm.runInContext(`renderPublicExpeditionSummary(
      {username:'trailfriend',visibility:'profile',summary_stats:{}},
      {id:'public-story',name:'A shared trip',detailsShared:true,startDate:'2026-10-01'}
    )`, context);
    assert.doesNotMatch(post, /data-guild-open-travel/);
    await vm.runInContext('returnToMyAtlas()', context);
    assert.equal(vm.runInContext('profileOnlyView', context), false);
    assert.equal(vm.runInContext('AppState.viewOnly', context), false);
    assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(guildProfiles.map(profile => profile.username))', context)), ['local-explorer']);
    assert.equal(element('guildSearchInput').value, 'local query');
    assert.equal(element('guildSearchLabel').classList.contains('hidden'), false);
    assert.equal(localStorage.getItem('cartovella_state'), localPassport);
  } finally {
    context.fetch = originalFetch;
    context.window.location = originalLocation;
    context.window.history = originalHistory;
    names.forEach(name => { context[name] = originalFunctions[name]; });
    localStorage.setItem('cartovella_state', originalLocal ?? '');
    if (originalLocal === null) localStorage.removeItem('cartovella_state');
    element('guildSearchInput').value = originalSearch;
    vm.runInContext(`applyPassport(migratePassport(${originalPassport}));
      guildProfiles = JSON.parse(${JSON.stringify(originalProfiles)});
      guildProfilesLoaded = ${originalLoaded};
      activePublicAtlasUsername = null;
      profileOnlyView = ${originalOnlyView};
      guildStateBeforeProfileView = null;
      AppState.currentTab = ${JSON.stringify(originalCurrentTab)};
      localAtlasReturnTab = ${JSON.stringify(originalReturnTab)};
      AppState.viewOnly = false`, context);
  }
});
check('rare-and-higher rarity text and achievement borders receive glow styling', () => {
  for (const rarity of ['rare', 'epic', 'legendary', 'mythic']) {
    assert.ok(html.includes(`.achievement-icon[data-rarity="${rarity}"]`));
    assert.ok(html.includes(`.achievement-rarity[data-rarity="${rarity}"]`));
  }
  assert.match(html, /\.biome-badge-frame\s*\{[\s\S]*?border-color:\s*var\(--rarity-color\);[\s\S]*?box-shadow:/);
  assert.ok(html.includes('#biomedexContainer .achievement-rarity[data-rarity="rare"]'));
  assert.ok(html.includes('.rarity-glow-text[data-rarity="rare"]'));
});
vm.runInContext("AppState.pins = { fiordland: 'v', retired_destination: 'v', 'world-af-band-e-amir': 'v', npsa: 'v' }; updateHud();", context);
check('international visits, retired saves and NPS-only US counts stay distinct', () => {
  assert.equal(vm.runInContext('calculateStats().usParksCount', context), 1);
  assert.equal(vm.runInContext('calculateStats().visitedParks.length', context), 3);
  assert.equal(vm.runInContext('calculateStats().countriesCount', context), 3);
  assert.ok(element('savedCatalogStatus').textContent.includes('1 saved destination'));
  assert.equal(vm.runInContext('AppState.pins.retired_destination', context), 'v');
});
check('national park achievement counts visits and lived statuses using the scratch map ledger', () => {
  const result = vm.runInContext(`(() => {
    const saved = { ...AppState };
    try {
      Object.assign(AppState, {
        pins: { npsa: 'v', redw: 'l', yell: 'w', seki: 'v' },
        expeditions: [], nationalParkScratch: { sequ: 'v', kica: 'w' },
        statusOverrides: { pins: {}, nationalParks: {} }
      });
      const partial = computeStats().usNationalParksCount;
      AppState.nationalParkScratch.kica = 'l';
      const both = computeStats().usNationalParksCount;
      AppState.statusOverrides.pins.redw = 'un';
      const overridden = computeStats().usNationalParksCount;
      AppState.pins = Object.fromEntries(PARKS.map(p => [p.id, 'v']));
      AppState.nationalParkScratch = {};
      AppState.statusOverrides = {};
      const all = computeStats().usNationalParksCount;
      return { partial, both, overridden, all };
    } finally {
      Object.assign(AppState, saved);
    }
  })()`, context);
  assert.deepEqual({ ...result }, { partial: 3, both: 4, overridden: 3, all: 64 });
});
check('Terra Incognita unlocks at two visited countries without requiring a home base', () => {
  const progress = vm.runInContext(`(() => {
    const saved = {
      regions: AppState.regions,
      pins: AppState.pins,
      customLocations: AppState.customLocations,
      customPois: AppState.customPois,
      expeditions: AppState.expeditions
    };
    try {
      AppState.regions = { 'c:United States of America': 'v' };
      AppState.pins = {};
      AppState.customLocations = [];
      AppState.customPois = [];
      AppState.expeditions = [];
      const terraIncognita = ACHIEVEMENTS.find(achievement => achievement.id === 'international');
      const oneCountry = terraIncognita.progress(calculateStats());
      AppState.regions['c:Canada'] = 'v';
      const twoCountries = terraIncognita.progress(calculateStats());
      return { oneCountry, twoCountries, goal: terraIncognita.tiers[0].goal };
    } finally {
      Object.assign(AppState, saved);
    }
  })()`, context);
  assert.deepEqual({ ...progress }, { oneCountry: 1, twoCountries: 2, goal: 2 });
});
element('bucketSearch').value = 'afghanistan';
vm.runInContext('renderBucketListView()', context);
check('international ledger searches countries and shows attributed source metadata', () => {
  assert.ok(element('bucketListGrid').innerHTML.includes('Band-e Amir'));
  assert.ok(element('bucketListGrid').innerHTML.includes('Learn more'));
  assert.ok(!element('bucketListGrid').innerHTML.includes('Official NPS site'));
  assert.ok(element('bucketListGrid').innerHTML.includes('Established: 2009'));
  const popup = vm.runInContext("createPopupContent(PARKS.find(p => p.id === 'world-al-butrint'))", context);
  assert.ok(popup.includes('UNESCO World Heritage'));
  assert.ok(popup.includes('Learn more'));
});
context.fetch = async url => url.includes('worldwide') || url.includes('wikidata')
  ? { ok: false, status: 404 }
  : { ok: true, json: async () => actualSnapshot };
context.console = { error() {} };
await vm.runInContext('loadWorldwideCatalog()', context);
context.console = testConsole;
check('international loading failures preserve NPS data and saved international records', () => {
  assert.equal(vm.runInContext('PARKS.length', context), actualSnapshot.total);
  assert.equal(vm.runInContext('AppState.pins.fiordland', context), 'v');
  assert.ok(element('worldwideCatalogStatus').textContent.includes("couldn't load"));
});
context.fetch = async url => ({
  ok: true, json: async () => url.includes('wikidata') ? wikidata : url.includes('worldwide') ? worldwide : actualBiomes
});
await vm.runInContext('loadWorldwideCatalog();', context);
await vm.runInContext('loadBiomeCatalog();', context);
check('Wikidata destinations have distinct provenance and searchable country metadata', () => {
  const popup = vm.runInContext("createPopupContent(PARKS.find(p => p.name === 'Banff National Park'))", context);
  assert.ok(popup.includes('Learn more'));
  assert.ok(!popup.includes('Wikidata query'));
  assert.ok(!popup.includes('Parks of the World'));
  assert.ok(!popup.includes('Official NPS site'));
  assert.ok(element('worldwideCatalogStatus').textContent.includes('international parks loaded'));
});
vm.runInContext("AppState.pins = Object.fromEntries(PARKS.filter(p => p.intl && !p.countryCode).map(p => [p.id, 'v']));", context);
check('unknown and non-country labels count as visits, never fabricated country credit', () => {
  assert.ok(vm.runInContext('calculateStats().visitedParks.length', context) > 0);
  assert.equal(vm.runInContext('calculateStats().countriesCount', context), 0);
});
context.fetch = async url => url.includes('wikidata') ? { ok: false, status: 503 } :
  { ok: true, json: async () => worldwide };
await vm.runInContext('loadWorldwideCatalog()', context);
check('Wikidata failure retains curated parks and NPS while reporting partial coverage', () => {
  assert.equal(vm.runInContext('PARKS.length', context), actualSnapshot.total + 72);
  assert.equal(vm.runInContext('wikidataCatalogLoaded', context), false);
  assert.ok(element('wikidataCatalogStatus').textContent.includes("couldn't load"));
  assert.ok(vm.runInContext("PARKS.some(p => p.id === 'fiordland')", context));
});
context.fetch = async url => url.includes('worldwide') ? { ok: false, status: 503 } :
  { ok: true, json: async () => wikidata };
await vm.runInContext('loadWorldwideCatalog()', context);
check('curated source failure does not discard independently loaded Wikidata parks', () => {
  assert.equal(vm.runInContext('PARKS.length', context), actualSnapshot.total + internationalCatalog.normalizeWikidata(wikidata).parks.length);
  assert.equal(vm.runInContext('worldwideCatalogLoaded', context), false);
  assert.equal(vm.runInContext('wikidataCatalogLoaded', context), true);
});
context.fetch = async url => ({
  ok: true, json: async () => url.includes('wikidata') ? wikidata : url.includes('worldwide') ? worldwide : actualBiomes
});
await vm.runInContext('loadWorldwideCatalog();', context);
await vm.runInContext('loadBiomeCatalog();', context);
vm.runInContext("AppState.pins = { yell: 'v', ever: 'v', drto: 'v' }; updateHud();", context);
context.fetch = async () => ({ ok: false, status: 404 });
context.console = { error() {} };
await vm.runInContext('loadBiomeCatalog()', context);
context.console = testConsole;
vm.runInContext('updateHud()', context);
check('biome fetch failures disable collection and bonuses, not park progress', () => {
  assert.equal(element('hudBiomesCount').textContent, '-- / 14');
  assert.equal(element('hudParksCount').textContent, `3 / ${actualSnapshot.total}`);
  assert.equal(vm.runInContext('calculateStats().biomesSet.size', context), 0);
  assert.ok(element('biomeCatalogStatus').textContent.includes('unavailable'));
  assert.equal(element('toastTitle').textContent, 'Biome data unavailable');
});
context.fetch = async () => ({ ok: false, status: 404 });
context.console = { error() {} };
await vm.runInContext('loadNpsCatalog()', context);
context.console = testConsole;
check('catalog failures are surfaced', () => {
  assert.ok(element('npsCatalogStatus').textContent.includes("couldn't load"));
  assert.equal(element('toastTitle').textContent, 'U.S. parks unavailable');
});
check('dataset status lives in Settings and the obsolete map legend is removed', () => {
  const settings = html.slice(html.indexOf('<details id="settingsMenu"'), html.indexOf('</details>'));
  assert.ok(settings.includes('id="npsCatalogStatus"'));
  assert.ok(settings.includes('id="btnRetryNps"'));
  assert.ok(settings.includes('aria-label="Settings"'));
  assert.ok(html.includes('isolate z-0 overflow-hidden'));
  assert.ok(!html.includes('id="rpgMapLegend"'));
  assert.ok(!html.includes('<!-- Map Legend'));
});
check('credits are reachable from Settings without adding a main-navigation button', () => {
  const settings = html.slice(html.indexOf('<details id="settingsMenu"'), html.indexOf('</details>'));
  const credits = html.slice(html.indexOf('<dialog id="creditsDialog"'), html.indexOf('</dialog>', html.indexOf('<dialog id="creditsDialog"')));
  assert.ok(settings.includes('id="btnOpenCredits"'));
  assert.ok(credits.includes('aria-labelledby="creditsTitle"'));
  assert.ok(credits.includes('How it started'));
  assert.ok(credits.includes('APIs, data &amp; services'));
  assert.ok(credits.includes('Art &amp; assets'));
  assert.ok(credits.includes('Modular Fantasy Cards Asset Pack'));
  assert.ok(html.includes("document.getElementById('btnOpenCredits').addEventListener('click'"));
  assert.ok(!html.includes('data-tab="credits"'));
});
check('header save status shows relative cloud-save age only for signed-in explorers', () => {
  const originalSession = JSON.stringify(vm.runInContext('cloudSession', context));
  const originalSavedAt = vm.runInContext('lastCloudSavedAt', context);
  const originalMessage = JSON.stringify(vm.runInContext('latestCloudStatusMessage', context));
  const originalFailed = vm.runInContext('latestCloudStatusFailed', context);
  const originalViewOnly = vm.runInContext('AppState.viewOnly', context);
  const originalDirty = localStorage.getItem('cartovella_cloud_dirty');
  try {
    vm.runInContext(`
      cloudSession = { access_token: 'test-token', user: { id: 'save-status-test' } };
      AppState.viewOnly = false;
      lastCloudSavedAt = Date.now() - 10000;
      latestCloudStatusMessage = 'Saved to cloud';
      latestCloudStatusFailed = false;
      updateHeaderSaveStatus();
    `, context);
    localStorage.setItem('cartovella_cloud_dirty', 'false');
    vm.runInContext('updateHeaderSaveStatus()', context);
    assert.equal(element('headerSaveStatus').textContent, 'Saved 10 sec ago');
    assert.equal(element('headerSaveStatus').classList.contains('hidden'), false);
    vm.runInContext("latestCloudStatusMessage = 'Saving changes to your cloud passport…'; updateHeaderSaveStatus()", context);
    assert.equal(element('headerSaveStatus').textContent, 'Saving…');
    vm.runInContext('cloudSession = null; updateHeaderSaveStatus()', context);
    assert.equal(element('headerSaveStatus').classList.contains('hidden'), true);
  } finally {
    vm.runInContext(`
      cloudSession = ${originalSession};
      lastCloudSavedAt = ${originalSavedAt === null ? 'null' : originalSavedAt};
      latestCloudStatusMessage = ${originalMessage};
      latestCloudStatusFailed = ${originalFailed};
      AppState.viewOnly = ${originalViewOnly};
      updateHeaderSaveStatus();
    `, context);
    if (originalDirty === null) localStorage.removeItem('cartovella_cloud_dirty');
    else localStorage.setItem('cartovella_cloud_dirty', originalDirty);
  }
});
check('progressive oceans and water-only corridors use a cached combined land stencil', () => {
  assert.ok(html.includes('TravelLedger.waterFogRoutes(exp)'));
  assert.ok(html.includes('waterRoutes.push(isFlight ? flightFogRoute(route) : route)'));
  assert.ok(html.includes('scene.waterRoutes.forEach(route => punchFogRoute(route, 160.934))'));
  assert.ok(html.includes('function oceanFogOpacity()'));
  assert.ok(html.includes('function paintLandFogStencil()'));
  assert.ok(!html.includes('function hasUnlockedOcean'));
  assert.ok(!html.includes('function paintLandFogPolygon'));
  for (const name of ['WATER_FOG_RADIUS_KM','WATER_ROUTE_SAMPLE_KM','waterFogRouteCache',
    'destinationCoordinate','isOceanCoordinate','oceanHasClearance','waterRoutePoints','punchWaterFogRoute']) {
    assert.ok(!html.includes(name));
  }
  assert.ok(html.includes("Rail and walking routes don't clear fog"));
});
vm.runInContext(`
  map = {
    options: { crs: { scale: zoom => 256 * Math.pow(2, zoom) } },
    getZoom: () => 4,
    getSize: () => ({ x: 800, y: 600 }),
    getZoomScale: zoom => Math.pow(2, zoom - 4),
    getCenter: () => ({ lat: 0, lng: 0 }),
    project: (point, zoom) => ({
      x: point.lng * Math.pow(2, zoom), y: point.lat * Math.pow(2, zoom),
      subtract(other) { return { x: this.x - other.x, y: this.y - other.y }; }
    }),
    latLngToContainerPoint: () => ({ x: -500, y: 300 })
  };
  fogCanvas = document.getElementById('fogCanvasOverlay');
`, context);
check('fog radius scales continuously with zoom without a 25-pixel floor', () => {
  const radius = vm.runInContext('calculatePixelRadius(0, 85)', context);
  assert.ok(radius < 25 && radius > 0);
  vm.runInContext('map.getZoom = () => 5;', context);
  assert.equal(vm.runInContext('calculatePixelRadius(0, 85)', context), radius * 2);
  vm.runInContext('map.getZoom = () => 4;', context);
  assert.equal(vm.runInContext('calculatePixelRadius(90, 85)', context),
    vm.runInContext('calculatePixelRadius(85.05112878, 85)', context));
});
check('fog canvas overscan is sized for a Leaflet pane and animates with map zooms', () => {
  vm.runInContext('resizeFogCanvas()', context);
  assert.equal(element('fogCanvasOverlay').width, 2400);
  assert.equal(element('fogCanvasOverlay').height, 1800);
  assert.equal(element('fogCanvasOverlay').style.transform || '', '');
  assert.match(html, /map\.createPane\('fogCanvasPane'\)/);
  assert.match(html, /map\.getPane\('fogCanvasPane'\)\.appendChild\(fogCanvas\)/);
  assert.match(html, /fogCanvas\.classList\.add\('leaflet-zoom-animated'\)/);
  assert.match(html, /\.leaflet-zoom-anim #fogCanvasOverlay \{\s*transition: transform 0\.25s cubic-bezier\(0, 0, 0\.25, 1\)/);
  assert.match(html, /map\.on\('zoomstart', \(\) => \{ fogZoomAnimating = true; \}\)/);
  assert.match(html, /map\.on\('zoom', \(\) => transformFogCanvasForZoom\(map\.getCenter\(\), map\.getZoom\(\)\)\)/);
  assert.match(html, /function showFog\(\) \{\s*if \([^\n]*\) return;\s*positionFogCanvas\(\);/);
  assert.match(html, /zoomAnimationThreshold:\s*1/);
});
check('fog canvas follows the viewport and scales with the map like Leaflet renderers', () => {
  const result = vm.runInContext(`(()=>{
    const saved = {L: globalThis.L, map, fogCanvas, fogPadding, fogViewOffset, fogFrame, tab: AppState.currentTab};
    const point = (x, y) => ({x, y,
      add(o){ o = Array.isArray(o) ? {x:o[0], y:o[1]} : o; return point(x + o.x, y + o.y); },
      subtract(o){ o = Array.isArray(o) ? {x:o[0], y:o[1]} : o; return point(x - o.x, y - o.y); },
      multiplyBy(k){ return point(x * k, y * k); }, round(){ return point(Math.round(x), Math.round(y)); },
      clone(){ return point(x, y); }});
    const calls = [];
    try {
      L = {DomUtil: {setPosition: (el, p) => calls.push(['position', p.x, p.y]),
        setTransform: (el, p, s) => calls.push(['transform', p.x, p.y, s])}};
      // The map pane has been dragged 300px left and 100px up since the pixel origin was set.
      map = {getZoom: () => 5, getZoomScale: (z, from) => 2 ** (z - from), getPixelOrigin: () => point(1000, 2000),
        containerPointToLayerPoint: () => point(300, 100), latLngToLayerPoint: () => point(350, 160),
        _getNewPixelOrigin: (center, zoom) => point(2400, 4300)};
      fogCanvas = {style: {}}; fogPadding = {x: 800, y: 600}; AppState.currentTab = 'map';
      positionFogCanvas();
      const drawn = fogLayerPoint([0, 0]);
      transformFogCanvasForZoom({lat: 0, lng: 0}, 6);
      return {calls, offset: fogViewOffset, drawn: {x: drawn.x, y: drawn.y}};
    } finally {
      ({map, fogCanvas, fogPadding, fogViewOffset, fogFrame} = saved); globalThis.L = saved.L;
      AppState.currentTab = saved.tab;
    }
  })()`, context);
  const plain = JSON.parse(JSON.stringify(result));
  assert.deepEqual(plain.offset, {x: 300, y: 100});
  assert.deepEqual(plain.drawn, {x: 50, y: 60}, 'fog geometry is drawn relative to the current viewport');
  assert.deepEqual(plain.calls[0], ['position', -500, -500], 'the overscan surrounds the dragged viewport');
  // (topLeft + oldOrigin) * scale - newOrigin, matching L.Renderer#_updateTransform.
  assert.deepEqual(plain.calls[1], ['transform', (-500 + 1000) * 2 - 2400, (-500 + 2000) * 2 - 4300, 2]);
});
check('unchanged fog canvas dimensions retain the bitmap and size changes release the backup', () => {
  const result = vm.runInContext(`(()=>{
    const saved = {map, fogCanvas, fogPadding, fogComposite, fogBackup};
    let writes = 0, width = 2400, height = 1800;
    try {
      map = {...map, getSize:()=>({x:800,y:600})};
      fogCanvas = {style:{},
        get width(){return width;}, set width(value){writes++;width=value;},
        get height(){return height;}, set height(value){writes++;height=value;}};
      fogPadding = {x:800,y:600};
      fogComposite = {version:1}; fogBackup = {};
      resizeFogCanvas();
      const preserved = writes === 0 && fogComposite !== null && fogBackup !== null;
      map.getSize = ()=>({x:900,y:600});
      resizeFogCanvas();
      return {preserved, writes, cleared:fogComposite === null && fogBackup === null, width};
    } finally {
      ({map,fogCanvas,fogPadding,fogComposite,fogBackup} = saved);
    }
  })()`, context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {preserved:true, writes:2, cleared:true, width:2700});
});
check('fog canvas expands only when a zoom-out would otherwise expose its edges', () => {
  const saved = vm.runInContext('({ map, fogCanvas, fogCtx, fogPadding, fogCanvasExpandedForZoom })', context);
  const originalCreateElement = context.document.createElement;
  const operations = [];
  const ctx = {
    fillRect(...args) { operations.push(['fillRect', ...args]); },
    drawImage(...args) { operations.push(['drawImage', ...args]); }
  };
  const canvas = {
    width: 2400, height: 1800, style: {},
    getContext: () => ctx
  };
  try {
    context.document.createElement = () => ({
      width: 0, height: 0,
      getContext: () => ({ drawImage(...args) { operations.push(['snapshot', ...args]); } })
    });
    context.testFogZoomMap = {
      getZoom: () => 6,
      getZoomScale: (target, current) => 2 ** (target - current),
      getSize: () => ({ x: 800, y: 600 })
    };
    context.testFogCanvas = canvas;
    context.testFogCtx = ctx;
    vm.runInContext(`
      map=testFogZoomMap;fogCanvas=testFogCanvas;fogCtx=testFogCtx;fogPadding={x:800,y:600};
      fogCanvasExpandedForZoom=false;AppState.currentTab='map';expandFogCanvasForZoom(5);
    `, context);
    assert.equal(canvas.width, 2400, 'the normal one-level zoom stays within the existing overscan');
    vm.runInContext('expandFogCanvasForZoom(4)', context);
    assert.ok(canvas.width * 0.25 >= 800);
    assert.ok(canvas.height * 0.25 >= 600);
    assert.ok(vm.runInContext('fogPadding.x', context) > 800);
    assert.ok(operations.some(operation => operation[0] === 'snapshot'));
    assert.ok(operations.some(operation => operation[0] === 'fillRect'));
    assert.ok(operations.some(operation => operation[0] === 'drawImage'));
    assert.match(html, /map\.on\('zoomanim', event => \{\s*expandFogCanvasForZoom\(event\.zoom\);\s*transformFogCanvasForZoom\(event\.center, event\.zoom\);/);
    assert.match(html, /if \(fogCanvasExpandedForZoom\) \{\s*resizeFogCanvas\(\)/);
  } finally {
    context.document.createElement = originalCreateElement;
    context.testFogZoomState = saved;
    vm.runInContext(`
      map=testFogZoomState.map;fogCanvas=testFogZoomState.fogCanvas;fogCtx=testFogZoomState.fogCtx;
      fogPadding=testFogZoomState.fogPadding;fogCanvasExpandedForZoom=testFogZoomState.fogCanvasExpandedForZoom;
    `, context);
  }
});
check('fog geometry uses Leaflet layer coordinates relative to the drawn viewport', () => {
  vm.runInContext('map.latLngToLayerPoint = () => ({ x: 123, y: 456 });', context);
  assert.equal(vm.runInContext('fogLayerPoint([0, 0]).x', context), 123);
  assert.equal(vm.runInContext('fogLayerPoint([0, 0]).y', context), 456);
  vm.runInContext('delete map.latLngToLayerPoint;', context);
  assert.equal(vm.runInContext('fogLayerPoint([0, 0]).x', context), -500);
});
context.fogOperations = [];
vm.runInContext(`
  fogCtx = {
    setTransform(...args) { fogOperations.push(['transform', ...args]); },
    clearRect(...args) { fogOperations.push(['clear', ...args]); },
    fillRect(...args) { fogOperations.push(['fill', fogCtx.fillStyle, ...args]); },
    createRadialGradient() { return { addColorStop() {} }; },
    save() { fogOperations.push(['save']); },
    restore() { fogOperations.push(['restore']); },
    translate(...args) { fogOperations.push(['translate', ...args]); },
    beginPath() { fogOperations.push(['beginPath']); },
    moveTo(...args) { fogOperations.push(['moveTo', ...args]); },
    lineTo(...args) { fogOperations.push(['lineTo', ...args]); },
    arc(...args) { fogOperations.push(['arc', ...args]); },
    stroke() { fogOperations.push(['stroke', fogCtx.lineWidth, fogCtx.lineCap, fogCtx.lineJoin, fogCtx.shadowBlur]); },
    fill() {}
  };
  document.getElementById('fogToggleCheckbox').checked = true;
  AppState.mode = 'rpg';
  fogZoomAnimating = true;
  drawFogOfWar();
`, context);
check('fog redraws do not interrupt a running zoom animation', () => {
  assert.equal(context.fogOperations.length, 0);
});
vm.runInContext(`
  fogZoomAnimating = false;
  AppState.homeBase = null;
  PARKS = [{ id: 'edge', lat: 0, lng: 0 }];
  AppState.pins = { edge: 'v' };
  map.getZoom = () => 10;
  drawFogOfWar();
`, context);
check('offscreen clearings are culled by their radius, not a fixed 200-pixel cutoff', () => {
  assert.equal(context.fogOperations.filter(operation => operation[0] === 'arc').length, 1);
  assert.ok(context.fogOperations.some(operation => operation[0] === 'transform' && operation[5] === 800 && operation[6] === 600));
});
context.removedMarkers = [];
context.markerOptions = [];
context.L = {
  circleMarker: (point, options) => {
    context.markerOptions.push(options);
    return {
      addTo() { return this; },
      bindTooltip() {},
      bindPopup() {},
      on() {},
      setRadius() {},
      setStyle() {},
      setTooltipContent() {}
    };
  }
};
vm.runInContext(`
  map.removeLayer = marker => removedMarkers.push(marker);
  map.getBounds = () => ({ pad: () => ({ contains: () => true }) });
  PARKS = [
    { id: 'visited', lat: 1, lng: 1, name: 'Visited' },
    { id: 'wish', lat: 2, lng: 2, name: 'Wishlist' },
    { id: 'unknown', lat: 3, lng: 3, name: 'Unknown' }
  ];
  AppState.pins = { visited: 'v', wish: 'w' };
`, context);
check('all pin filters work and None removes previously rendered markers', () => {
  for (const [filter, ids] of [
    ['all', ['visited', 'wish', 'unknown']], ['v', ['visited']], ['w', ['wish']], ['none', []]
  ]) {
    vm.runInContext(`AppState.pinFilter = '${filter}'; renderParkMarkers();`, context);
    assert.deepEqual(Array.from(vm.runInContext('Object.keys(leafletMarkers)', context)), ids);
  }
  assert.equal(context.removedMarkers.length, 4);
  assert.ok(context.markerOptions.every(options => options.pane === 'destinationMarkerPane'));
  assert.equal(vm.runInContext('AppState.pins.visited', context), 'v');
});
check('marker styling does no redundant canvas work when its status is unchanged', () => {
  let radii=0,styles=0;
  context.performanceMarker={setRadius(){radii++;},setStyle(){styles++;}};
  try {
    vm.runInContext('updateParkMarkerStyle(performanceMarker,undefined);updateParkMarkerStyle(performanceMarker,undefined)',context);
    assert.equal(radii,1);
    assert.equal(styles,1);
    vm.runInContext("updateParkMarkerStyle(performanceMarker,'v');updateParkMarkerStyle(performanceMarker,'v')",context);
    assert.equal(radii,2);
    assert.equal(styles,2);
  } finally {delete context.performanceMarker;}
});
context.fogOperations.length = 0;
vm.runInContext(`
  AppState.mode = 'classic';
  document.getElementById('fogToggleCheckbox').checked = false;
  drawFogOfWar();
`, context);
check('classic mode clears the canvas and skips shroud painting while RPG still ignores the disabled checkbox', () => {
  assert.ok(context.fogOperations.some(operation => operation[0] === 'clear'));
  assert.ok(!context.fogOperations.some(operation => operation[0] === 'fill'));
  assert.ok(html.includes('.mode-classic #fogCanvasOverlay {'));
  context.fogOperations.length = 0;
  vm.runInContext("AppState.mode='rpg';drawFogOfWar()", context);
  assert.ok(context.fogOperations.some(operation => operation[0] === 'fill'));
  assert.ok(context.fogOperations.some(operation =>
    operation[0] === 'fill' && operation[1] === 'rgba(235, 239, 245, 0.99)'));
});

const customLocation = {
  id: 'custom-reference', name: 'Colosseum <test>', lat: 41.8902, lng: 12.4922, status: 'v',
  elevation: { meters: 100, feet: 328.084 }, political: { countries: ['Italy'], states: [], counties: [] },
  ecoregions: [{ id: 1, name: 'Italian forests', biomeId: 12, realm: 'Palearctic' }],
  biomes: ['12'], biomeStatus: 'matched',
  rarity: { method: 'osm-poi-density', category: 'Deep Cut', nearbyPoiCount: 30, nearestHighwayKm: null },
  lookedUpAt: new Date().toISOString()
};
context.customLocation = travelLedger.normalizePoi(customLocation, coordinateLookups);
vm.runInContext(`
  AppState.customLocations = [customLocation];
  AppState.pins = {};
  AppState.regions = {};
  AppState.homeBase = null;
  BIOMES = Ecoregions.biomeDefinitions();
  BIOMES['12'].xp = 30;
  PARKS = [{ id: 'yose', name: 'Yosemite', lat: 37.75, lng: -119.59, biomes: [] }];
`, context);
check('custom coordinates collect real biomes and countries without counting as NPS visits or park achievements', () => {
  assert.equal(vm.runInContext('calculateStats().usParksCount', context), 0);
  assert.equal(vm.runInContext('calculateStats().visitedParks.length', context), 0);
  assert.equal(vm.runInContext('calculateStats().countriesCount', context), 1);
  assert.deepEqual(Array.from(vm.runInContext('calculateStats().biomesSet', context)), ['12']);
  const firstCountryXp = vm.runInContext('calculateStats().xp', context);
  assert.equal(firstCountryXp, 75);
  vm.runInContext(`AppState.customLocations[0].political.countries = ['Italy','France','Japan'];
    statsCache = null`, context);
  assert.equal(vm.runInContext('calculateStats().countriesCount', context), 3);
  assert.equal(vm.runInContext('calculateStats().xp', context) - firstCountryXp, 100);
  vm.runInContext(`AppState.customLocations[0].political.countries = ['Italy'];
    statsCache = null`, context);
  vm.runInContext("AppState.customLocations[0].status = 'w'", context);
  assert.equal(vm.runInContext('calculateStats().countriesCount', context), 0);
  assert.equal(vm.runInContext('calculateStats().biomesSet.size', context), 0);
  vm.runInContext("AppState.customLocations[0].status = 'v'", context);
});
element('bucketSearch').value = 'italian forests';
vm.runInContext('renderBucketListView()', context);
check('custom ledger and popup show elevation, regions, source credits, and clearly labeled density estimates', () => {
  assert.ok(element('bucketListGrid').innerHTML.includes('Colosseum &lt;test&gt;'));
  assert.ok(element('bucketListGrid').innerHTML.includes('328 ft'));
  assert.ok(element('bucketListGrid').innerHTML.includes('Rarity: '));
  assert.ok(!element('bucketListGrid').innerHTML.includes('OSM data timestamp'));
  const popup = vm.runInContext('createPopupContent(customDestinations()[0])', context);
  assert.ok(popup.includes('OpenStreetMap contributors'));
  assert.ok(!popup.includes('Official NPS'));
});
let savedJson;
const passportLocalValues = new Map();
context.localStorage = {
  get length() { return passportLocalValues.size; },
  key(index) { return [...passportLocalValues.keys()][index] ?? null; },
  setItem(key, value) {
    passportLocalValues.set(key, String(value));
    if (key === 'cartovella_state') savedJson = String(value);
  },
  getItem(key) { return key === 'cartovella_state' ? savedJson ?? null : passportLocalValues.get(key) ?? null; },
  removeItem(key) {
    passportLocalValues.delete(key);
    if (key === 'cartovella_state') savedJson = null;
  }
};
const indexedPassportValues = new Map();
const fakePassportDatabase = {
  objectStoreNames: { contains: () => true },
  transaction() {
    const transaction = {
      objectStore: () => ({
        put(value, key) { indexedPassportValues.set(key, value); },
        get(key) {
          const request = {};
          queueMicrotask(() => {
            request.result = indexedPassportValues.get(key);
            request.onsuccess?.();
          });
          return request;
        },
        delete(key) { indexedPassportValues.delete(key); }
      })
    };
    queueMicrotask(() => transaction.oncomplete?.());
    return transaction;
  },
  close() {}
};
context.window.indexedDB = {
  open() {
    const request = {};
    queueMicrotask(() => {
      request.result = fakePassportDatabase;
      request.onsuccess?.();
    });
    return request;
  }
};
context.window.location = { search: '' };
context.atob = value => Buffer.from(value, 'base64').toString('binary');
vm.runInContext('AppState.viewOnly = false; saveState(); AppState.customLocations = []; loadPersistedState();', context);
check('passport storage preflight routes oversized saves to IndexedDB', () => {
  const smallSave = vm.runInContext(
    `preparePassportForStorage({version:2,expeditions:[],test:'small'})`, context
  );
  const largeSave = vm.runInContext(
    `preparePassportForStorage({version:2,expeditions:[],test:'x'.repeat(2400000)})`, context
  );
  assert.equal(smallSave.useIndexedDb, false);
  assert.equal(largeSave.useIndexedDb, true);
  assert.ok(largeSave.bytes > 4.5 * 1024 * 1024);
});
check('custom metadata survives local save/load and read-only shared passports; legacy files default to empty custom locations', () => {
  assert.equal(vm.runInContext('AppState.customLocations[0].name', context), customLocation.name);
  assert.equal(JSON.parse(savedJson).version, 2);
  assert.equal(vm.runInContext('AppState.customLocations[0].rarity.reviewCount', context), null);
  assert.equal(vm.runInContext('AppState.customLocations[0].rarity.rarityTier', context), 'Deep Cut');
  context.window.location.search = '?d=' + encodeURIComponent(Buffer.from(encodeURIComponent(savedJson)).toString('base64'));
  vm.runInContext('AppState.customLocations = []; loadPersistedState()', context);
  assert.equal(vm.runInContext('AppState.viewOnly', context), true);
  assert.equal(vm.runInContext('AppState.customLocations.length', context), 1);
  const before = savedJson;
  vm.runInContext("setPinStatus('custom-reference', 'un')", context);
  assert.equal(vm.runInContext('AppState.customLocations.length', context), 1);
  assert.equal(savedJson, before);
  context.window.location.search = '';
  savedJson = '{"pins":{},"regions":{}}';
  vm.runInContext('AppState.viewOnly = false; loadPersistedState()', context);
  assert.equal(vm.runInContext('AppState.customLocations.length', context), 0);
});
const indexedDbSave = await vm.runInContext(`(async () => {
  AppState.viewOnly = false;
  AppState.extraPassportFields = { largeTestValue: 'x'.repeat(2400000) };
  const saved = await saveState({ recordEdit: false });
  const stored = await readPassportFromIndexedDb();
  AppState.extraPassportFields = {};
  await loadPersistedState();
  return {
    saved,
    backend: localStorage.getItem('cartovella_state_backend'),
    storedLargePassport: stored?.includes('"largeTestValue') && stored.includes('x'.repeat(100)),
    restoredLength: AppState.extraPassportFields.largeTestValue?.length
  };
})()`, context);
check('oversized passports are persisted in IndexedDB and selected as the active local copy', () => {
  assert.equal(indexedDbSave.saved, true, JSON.stringify(indexedDbSave));
  assert.equal(indexedDbSave.backend, 'indexeddb');
  assert.equal(indexedDbSave.storedLargePassport, true);
  assert.equal(indexedDbSave.restoredLength, 2400000);
  assert.equal(savedJson, null);
});
vm.runInContext('AppState.extraPassportFields = {}; saveState({ recordEdit: false });', context);
check('legacy Terra Incognita passport storage migrates to Cartovella without losing data', () => {
  const previousStorage = context.localStorage;
  const previousPassport = savedJson;
  const values = new Map([['terra_incognita_state', JSON.stringify({ version: 2, pins: { yell: 'v' } })]]);
  context.localStorage = {
    get length() { return values.size; },
    key(index) { return [...values.keys()][index] ?? null; },
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); }
  };
  context.window.location.search = '';
  vm.runInContext('AppState.viewOnly = false; loadPersistedState()', context);
  assert.equal(values.has('terra_incognita_state'), false);
  assert.equal(JSON.parse(values.get('cartovella_state')).pins.yell, 'v');
  context.localStorage = previousStorage;
  context.passportRestoreFixture = previousPassport;
  vm.runInContext('AppState.viewOnly = false; applyPassport(migratePassport(JSON.parse(passportRestoreFixture)))', context);
  delete context.passportRestoreFixture;
});
check('local storage compacts long route geometry and expands it losslessly to five decimal places', () => {
  context.routeCompressionFixture = Array.from({ length: 500 }, (_, index) => [
    38.123456 + index * 0.00123,
    -121.765432 + Math.sin(index / 20) * 0.2
  ]);
  const compact = vm.runInContext(`compactPassportForStorage({
    version:2,expeditions:[{id:'route',routeLegs:[{mode:'road',routeCoords:routeCompressionFixture}]}]
  })`, context);
  assert.equal(compact.storageFormat, 'encoded-route-polyline-v1');
  assert.equal(typeof compact.expeditions[0].routeLegs[0].routePolyline, 'string');
  assert.equal(compact.expeditions[0].routeLegs[0].routeCoords, undefined);
  assert.ok(JSON.stringify(compact).length < JSON.stringify(context.routeCompressionFixture).length);
  context.compactRouteFixture = compact;
  const expanded = vm.runInContext('expandStoredPassport(compactRouteFixture).expeditions[0].routeLegs[0].routeCoords', context);
  assert.equal(expanded.length, context.routeCompressionFixture.length);
  expanded.forEach((point, index) => point.forEach((value, axis) =>
    assert.ok(Math.abs(value - context.routeCompressionFixture[index][axis]) <= 0.0000051)));
  assert.throws(() => vm.runInContext(
    "expandStoredPassport({storageFormat:'encoded-route-polyline-v1',expeditions:[{routeLegs:[{mode:'road'}]}]})",
    context
  ), /compact route geometry/);
  delete context.routeCompressionFixture;
  delete context.compactRouteFixture;
});
check('recovery bundle import merges the unsaved expedition into a normal passport payload', () => {
  context.crypto = { randomUUID: () => 'recovered-trip' };
  context.recoveryFixture = {
    version: 2,
    expeditions: [],
    _unsavedExpeditionDraft: {
      name: 'Recovered road trip', reason: 'Family visit', startDate: '2026-10-01',
      endDate: '2026-10-02', dayTrip: false,
      stops: [
        { kind: 'place', id: 'recovery-start', name: 'Start', coords: [37, -120], travelMode: 'road' },
        { kind: 'place', id: 'recovery-end', name: 'End', coords: [38, -119], travelMode: 'road' }
      ],
      legs: [{
        mode: 'road', routeSource: 'routed', routeCoords: [[37, -120], [37.5, -119.5], [38, -119]],
        countyIds: []
      }],
      uploadedRoute: null
    }
  };
  const recovered = vm.runInContext('migratePassport(recoveryFixture)', context);
  assert.equal(recovered.expeditions.length, 1);
  assert.equal(recovered.expeditions[0].name, 'Recovered road trip');
  assert.deepEqual(Array.from(recovered.expeditions[0].routeStops, stop => stop.name), ['Start', 'End']);
  assert.equal(recovered.expeditions[0].routeLegs[0].routeCoords.length, 3);
  assert.equal(recovered._unsavedExpeditionDraft, undefined);
  delete context.recoveryFixture;
});
context.fogOperations.length = 0;
vm.runInContext(`
  map.project = null;
  fogCtx.moveTo = (...args) => fogOperations.push(['moveTo', ...args]);
  fogCtx.lineTo = (...args) => fogOperations.push(['lineTo', ...args]);
  fogCtx.closePath = () => fogOperations.push(['closePath']);
  fogCtx.fill = rule => fogOperations.push(['polygonFill', rule, fogCtx.shadowBlur]);
  fogCtx.stroke = () => fogOperations.push(['stroke', fogCtx.lineWidth, fogCtx.lineCap, fogCtx.lineJoin, fogCtx.shadowBlur]);
  npsBoundariesByCode = { yose: [{ type: 'Polygon', coordinates: [[[-120,37],[-119,37],[-119,38],[-120,37]]] }] };
  PARKS = [{ id: 'yose', lat: null, lng: null }];
  AppState.pins = { yose: 'v' };
  drawFogOfWar();
`, context);
check('visited NPS boundaries replace radial auras, retain parks without points, and use a zoom-scaled 10 km feather', () => {
  assert.equal(context.fogOperations.filter(operation => operation[0] === 'arc').length, 0);
  const fill = context.fogOperations.find(operation => operation[0] === 'polygonFill');
  assert.equal(fill[1], 'evenodd');
  assert.equal(fill[2], vm.runInContext('calculatePixelRadius(37, 10)', context));
});
context.fogOperations.length = 0;
vm.runInContext(`
  PARKS = [{ id: 'wiki-reference', lat: 41.89, lng: 12.49, intl: true }];
  AppState.pins = { 'wiki-reference': 'v' };
  drawFogOfWar();
`, context);
check('international point destinations keep their existing radial fallback', () => {
  assert.equal(context.fogOperations.filter(operation => operation[0] === 'arc').length, 1);
  assert.equal(context.fogOperations.filter(operation => operation[0] === 'polygonFill' && operation[1] === 'evenodd').length, 0);
});
context.fogOperations.length = 0;
vm.runInContext(`
  PARKS = [];
  AppState.customLocations = [{ ...customLocation, status: 'w' }];
  drawFogOfWar();
`, context);
check('wishlist custom pins do not clear fog', () => {
  assert.equal(context.fogOperations.filter(operation => operation[0] === 'arc').length, 0);
});
context.fogOperations.length = 0;
vm.runInContext(`
  AppState.customLocations = [];
  AppState.routes = [[[37,-120],[38,-119]]];
  drawFogOfWar();
  AppState.routes = [];
`, context);
check('existing route corridors remain round-capped and 40 km wide', () => {
  const stroke = context.fogOperations.find(operation => operation[0] === 'stroke');
  assert.equal(stroke[1], vm.runInContext('calculatePixelRadius(37.5, 40)', context));
  assert.equal(stroke[2], 'round');
});
const formLookupFeature = (name, coordinates, properties = {}) => ({
  type: 'Feature', id: name, properties: { name, ...properties },
  geometry: { type: 'Polygon', coordinates: [coordinates] }
});
const formLookupRing = [[10, 40], [15, 40], [15, 45], [10, 45], [10, 40]];
const formLookupIndexes = {
  countries: coordinateLookups.indexFeatures([
    formLookupFeature('Italy', formLookupRing)
  ], d3Geo),
  states: coordinateLookups.indexFeatures([
    formLookupFeature('Lazio', formLookupRing)
  ], d3Geo),
  counties: coordinateLookups.indexFeatures([
    { ...formLookupFeature('Lazio', formLookupRing, { country: 'Italy', isoA3: 'ITA' }), id: 'ITA:LAZ' }
  ], d3Geo),
  ecoregions: coordinateLookups.indexFeatures([
    formLookupFeature('Central Italian forests', formLookupRing, {
      ECO_ID: 1, ECO_NAME: 'Central Italian forests', BIOME_NUM: 12, REALM: 'Palearctic'
    })
  ], d3Geo)
};
context.CoordinateLookups = { ...coordinateLookups };
context.crypto = { randomUUID: () => 'saved-reference' };
context.d3 = { ...d3Geo, geoContains: d3Geo.geoContains };
check('dense route coverage is distance-sampled and cached by route', () => {
  context.denseCoverageRoute = Array.from({ length: 1000 }, (_, index) =>
    [39 + index * 0.00001, -105 + index * 0.00001]);
  const result = vm.runInContext(`(() => {
    const first = routeFogCenters(denseCoverageRoute, 20);
    return { count: first.length, reused: first === routeFogCenters(denseCoverageRoute, 20) };
  })()`, context);
  assert.ok(result.count < 10);
  assert.equal(result.reused, true);
});
context.formLookupIndexes = formLookupIndexes;
vm.runInContext('coordinateIndexes = formLookupIndexes; AppState.customLocations = [];', context);
element('customLocationName').value = 'Colosseum';
element('customLocationLat').value = '41.8902';
element('customLocationLng').value = '12.4922';
element('customLocationStatus').value = 'v';
element('customLocationCategory').value = 'waterfall';
const originalFetch = globalThis.fetch;
const originalWarn = console.warn;
const originalRequestAnimationFrame = context.requestAnimationFrame;
const originalPerformance = context.performance;
let queuedDiscoveryFrame = null;
let motionTime = 0;
const originalCustomRarityHelpers = vm.runInContext('({cachedRarity:CoordinateLookups.cachedRarity,lookupRarityWithFallback:CoordinateLookups.lookupRarityWithFallback})', context);
context.requestAnimationFrame = callback => { queuedDiscoveryFrame = callback; return 1; };
context.performance = { now: () => motionTime += 1300 };
globalThis.fetch = async url => {
  if (url.includes('open-meteo')) return { ok: false, status: 503 };
  if (url.includes('api.devonoverbey.com')) return { ok: false, status: 503 };
  if (url.includes('overpass-api.de')) return { ok: false, status: 504 };
  throw new Error(`Unexpected network request: ${url}`);
};
vm.runInContext(`
  CoordinateLookups.cachedRarity=()=>null;
  CoordinateLookups.lookupRarityWithFallback=async ()=>{throw new Error('signal timed out');};
`, context);
console.warn = () => {};
try {
  await element('customLocationForm').handlers.submit({ preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  queuedDiscoveryFrame?.();
} finally {
  globalThis.fetch = originalFetch;
  console.warn = originalWarn;
  context.requestAnimationFrame = originalRequestAnimationFrame;
  if (originalPerformance === undefined) delete context.performance;
  else context.performance = originalPerformance;
  context.originalCustomRarityHelpers = originalCustomRarityHelpers;
  vm.runInContext(`
    CoordinateLookups.cachedRarity=originalCustomRarityHelpers.cachedRarity;
    CoordinateLookups.lookupRarityWithFallback=originalCustomRarityHelpers.lookupRarityWithFallback;
    delete globalThis.originalCustomRarityHelpers;
  `, context);
}
vm.runInContext('coordinateIndexes = null;', context);
check('custom-location provider failures still save offline geography and waterfall achievement progress', () => {
  assert.equal(vm.runInContext('AppState.customLocations.length', context), 1);
  assert.equal(JSON.parse(savedJson).customPois[0].id, 'poi_saved-reference');
  const saved = JSON.parse(vm.runInContext('JSON.stringify(AppState.customPois[0])', context));
  assert.equal(saved.rarity, null);
  assert.equal(saved.rarityTier, 'Uncharted');
  assert.equal(saved.elevationFt, 0);
  assert.deepEqual(saved.political.countries, ['Italy']);
  assert.deepEqual(saved.political.states, ['Lazio']);
  assert.deepEqual(saved.political.counties, [{ id: 'ITA:LAZ', name: 'Lazio' }]);
  assert.deepEqual(saved.biomes, ['12']);
  assert.equal(vm.runInContext('calculateStats().metadataProgress.waterfalls', context), 1);
  assert.ok(!element('toastMsg').textContent.includes('rarity unavailable'));
  assert.ok(element('toastMsg').textContent.includes('Elevation unavailable'));
});
check('coordinate inputs stay empty as examples and only map-selected points populate the custom-location form', () => {
  assert.doesNotMatch(html, /id="expeditionCoordinate(?:Lat|Lng)"[^>]*placeholder=/);
  context.previousCustomLocationMap = vm.runInContext('map', context);
  vm.runInContext('map={getCenter:()=>({lat:45,lng:-120})};openCustomLocation()', context);
  assert.equal(element('customLocationLat').value, '');
  assert.equal(element('customLocationLng').value, '');
  vm.runInContext("openCustomLocation('44','-123');map=previousCustomLocationMap", context);
  assert.equal(element('customLocationLat').value, '44');
  assert.equal(element('customLocationLng').value, '-123');
  delete context.previousCustomLocationMap;
});
element('customLocationName').value = 'Colosseum';
element('customLocationLat').value = '41.8902';
element('customLocationLng').value = '12.4922';
element('customLocationStatus').value = 'v';
element('customLocationCategory').value = 'waterfall';
context.CoordinateLookups.lookupCoordinate = async () => { throw new Error('Overpass HTTP 503'); };
await element('customLocationForm').handlers.submit({ preventDefault() {} });
check('lookup failure leaves saved pins unchanged and presents a retryable error', () => {
  assert.equal(vm.runInContext('AppState.customLocations.length', context), 1);
  assert.ok(element('customLocationLookupStatus').textContent.includes('Not saved'));
  assert.ok(element('customLocationLookupStatus').textContent.includes('503'));
});
context.CoordinateLookups.lookupCoordinate = async () => customLocation;
context.crypto.randomUUID = () => 'another-reference';
context.localStorage.setItem = () => { throw new Error('Storage full'); };
await element('customLocationForm').handlers.submit({ preventDefault() {} });
check('failed persistence rolls back a new custom location rather than leaving an unsaved success', () => {
  assert.equal(vm.runInContext('AppState.customLocations.length', context), 1);
  assert.ok(element('customLocationLookupStatus').textContent.includes('Storage full'));
});
check('provider review metadata displays independently of OSM estimates and escapes provider names', () => {
  context.providerLocation = {
    ...customLocation,
    rarity: {
      placeName: '<script>Matched place</script>', reviewCount: 10001, popularityScore: 10001,
      rarityTier: 'Tourist Trap', matchedLat: customLocation.lat, matchedLng: customLocation.lng,
      cached: true, source: '<b>Licensed provider</b>'
    }
  };
  const metadata = vm.runInContext('customLocationMetadata({...providerLocation,custom:true})', context);
  assert.ok(metadata.includes('10,001 reviews'));
  assert.ok(!metadata.includes('<b>Licensed provider</b>'));
  assert.ok(!metadata.includes('<script>'));
  assert.ok(!metadata.includes('mapped POI nodes'));
});
context.localStorage.setItem = (key, value) => { if (key === 'cartovella_state') savedJson = value; };
savedJson = '{"version":3,"pins":{"yose":"v"}}';
vm.runInContext('AppState.viewOnly=false; loadPersistedState(); saveState();', context);
check('future passport versions are surfaced and cannot overwrite the original stored data', () => {
  assert.equal(savedJson, '{"version":3,"pins":{"yose":"v"}}');
  assert.equal(vm.runInContext('AppState.viewOnly', context), true);
  assert.equal(element('toastTitle').textContent, 'Saved passport unavailable');
});
vm.runInContext(`
  AppState.viewOnly=false;
  applyPassport(migratePassport({}));
  PARKS = [{id:'test',name:'Test park',lat:37,lng:-120,biomes:[],states:['California']}];
  coordinateIndexes=null;
`, context);
check('zero-progress achievements appear in the unmet section and started classes show exact progress', () => {
  vm.runInContext('renderPassportView()', context);
  const initial = element('achievementsContainer').innerHTML;
  assert.ok(initial.includes('data-achievement-section="unmet"'));
  assert.ok(initial.includes('data-achievement-class="parkVisits"'));
  assert.ok(initial.includes('The Overlander'));
  assert.ok(!initial.includes('Venture out'));
  vm.runInContext("AppState.pins.test='v'; renderPassportView()", context);
  const started = element('achievementsContainer').innerHTML;
  assert.ok(started.includes('Trailblazer'));
  assert.ok(started.includes('value="1" max="5"'));
  assert.ok(started.includes('The Overlander'));
  assert.ok(started.includes('Under Pressure'));
  assert.ok(!element('achievementsContainer').innerHTML.includes('Venture out'));
});
check('cosmetic changes save and redraw only customization, preserving the rest of the profile', () => {
  const originalRender = context.CharacterCreator.render;
  const originalSave = context.saveState;
  const originalProfile = context.renderPassportView;
  const previousCharacter = vm.runInContext('AppState.character', context);
  let options, saves = 0, renders = 0;
  context.CharacterCreator.render = value => { options = value; renders++; };
  context.saveState = () => { saves++; };
  context.renderPassportView = () => { throw new Error('Cosmetics rebuilt the whole profile'); };
  try {
    vm.runInContext('renderCharacterCustomization()', context);
    const character = characterCreator.normalizeCharacter({ ...previousCharacter, eyeColor: 'blue' });
    options.onChange(character);
    assert.equal(saves, 1);
    assert.equal(renders, 2);
    assert.equal(vm.runInContext('AppState.character.eyeColor', context), 'blue');
    context.saveState = () => { throw new Error('Storage unavailable'); };
    assert.throws(() => options.onChange({ ...character, eyeColor: 'green' }), /Storage unavailable/);
    assert.equal(vm.runInContext('AppState.character.eyeColor', context), 'blue');
    assert.equal(renders, 3, 'failed saves redraw the previous selection');
    assert.equal(element('toastTitle').textContent, 'Character not saved');
  } finally {
    context.CharacterCreator.render = originalRender;
    context.saveState = originalSave;
    context.renderPassportView = originalProfile;
    context.previousCharacterFixture = previousCharacter;
    vm.runInContext('AppState.character=previousCharacterFixture;delete globalThis.previousCharacterFixture', context);
  }
});
check('single-tier achievement cards show unlocked descriptions and international milestones share a class', () => {
  const container = element('achievementsContainer');
  const previousMarkup = container.innerHTML;
  context.achievementTestStats = {
    visitedParks: [], biomesSet: new Set(), rareBiomesCount: 0, statesCount: 0,
    countriesCount: 5, usNationalParksCount: 0, npsTotal: 0, usParksCount: 0,
    countyTotal: 0, countiesCount: 0, atlasCountriesCount: 10, atlasCountriesTotal: 10,
    metadataProgress: new Proxy({ subterranean: 1 }, {
      get: (target, key) => key in target ? target[key] : 0
    })
  };
  try {
    vm.runInContext('renderAchievementsView(achievementTestStats)', context);
    const markup = container.innerHTML;
    const singlePosition = markup.indexOf('data-achievement-class="subterranean"');
    const singleStart = markup.lastIndexOf('<article', singlePosition);
    const singleEnd = markup.indexOf('</article>', singlePosition);
    const singleTierCard = markup.slice(singleStart, singleEnd + '</article>'.length);
    assert.ok(singleTierCard.startsWith('<article'));
    assert.ok(!singleTierCard.includes('<details'));
    assert.ok(singleTierCard.includes('Log a land-based stop below sea level'));
    const countryClass = markup.match(
      /<details[^>]*data-achievement-class="countryVisits"[\s\S]*?<\/details>/
    )?.[0] || '';
    const countrySummary = countryClass.match(/<summary[\s\S]*?<\/summary>/)?.[0] || '';
    assert.ok(countrySummary.includes('How????'));
    assert.ok(countrySummary.includes('Visit every country/territory represented in the World Nations atlas'));
    for (const description of [
      'Visit 2 different countries', 'Log 5 different nations',
      'Visit every country/territory represented in the World Nations atlas'
    ]) assert.ok(countryClass.includes(description));
    assert.deepEqual(Array.from(vm.runInContext(
      "ACHIEVEMENT_CLASS_GROUPS.find(group=>group.id==='countryVisits').achievementIds", context
    )), ['international', 'countries', 'passportCollector', 'worldCitizen', 'halfCenturyEnvoy', 'centurionOfNations', 'worldAtlas']);
    const styledClasses = vm.runInContext(`Object.fromEntries(
      ACHIEVEMENT_CLASS_GROUPS.map(group => [group.id, group.achievementIds.map(id => {
        const achievement = ACHIEVEMENTS.find(item => item.id === id);
        return achievementCardStyle(achievement, achievement.tiers[0]);
      })])
    )`, context);
    for (const classId of ['parkVisits', 'biomeCoverage', 'stateVisits', 'countryVisits', 'waterfalls']) {
      assert.equal(new Set(styledClasses[classId]).size, styledClasses[classId].length,
        `${classId} achievements have individual background styles`);
    }
  } finally {
    container.innerHTML = previousMarkup;
    delete context.achievementTestStats;
  }
});
check('expanded achievement tiers omit the summary tier, rank downward, and keep an unearned capstone last', () => {
  const container = element('achievementsContainer');
  const previousMarkup = container.innerHTML;
  const previousCatalogLoaded = vm.runInContext('npsCatalogLoaded', context);
  const npsAchievement = vm.runInContext("ACHIEVEMENTS.find(achievement => achievement.id === 'nps')", context);
  const originalNpsProgress = npsAchievement.progress;
  context.achievementOrderTestStats = vm.runInContext(`({
    ...calculateStats(),
    visitedParks: Array.from({ length: 5 }, (_, index) => ({ id: 'tier' + index })),
    npsTotal: 100,
    usParksCount: 5
  })`, context);
  const getParkTierTitles = () => {
    const parkClass = container.innerHTML.match(
      /<details[^>]*data-achievement-class="parkVisits"[\s\S]*?<\/details>/
    )?.[0] || '';
    return {
      parkClass,
      titles: [...parkClass.matchAll(/data-achievement-tier="([^"]+)"/g)].map(([, title]) => title)
    };
  };
  try {
    vm.runInContext('npsCatalogLoaded=true; renderAchievementsView(achievementOrderTestStats)', context);
    const unearnedCapstone = getParkTierTitles();
    assert.deepEqual(unearnedCapstone.titles, [
      'America the Beautiful', 'Grand Voyager', 'Master Ranger', 'First Steps', 'Completionist Legend'
    ]);
    assert.ok(unearnedCapstone.parkClass.includes('>Trailblazer</h5>'));
    assert.ok(!unearnedCapstone.titles.includes('Trailblazer'));

    npsAchievement.progress = () => 10000;
    vm.runInContext('renderAchievementsView(achievementOrderTestStats)', context);
    const earnedCapstone = getParkTierTitles();
    assert.deepEqual(earnedCapstone.titles, [
      'America the Beautiful', 'Grand Voyager', 'Master Ranger', 'Trailblazer', 'First Steps'
    ]);
    assert.ok(earnedCapstone.parkClass.includes('>Completionist Legend</h5>'));
    assert.ok(!earnedCapstone.titles.includes('Completionist Legend'));
  } finally {
    npsAchievement.progress = originalNpsProgress;
    vm.runInContext(`npsCatalogLoaded=${previousCatalogLoaded}; renderAchievementsView()`, context);
    container.innerHTML = previousMarkup;
    delete context.achievementOrderTestStats;
  }
});
check('unappraised custom locations expose a name-and-location appraisal retry', () => {
  context.rarityRetryFixture = {
    id: 'poi_spirit_falls', name: 'Spirit Falls', custom: true, status: 'v',
    lat: 47.8, lng: -123.4, elevationFt: 423, rarity: null, rarityTier: 'Uncharted',
    political: { countries: [], states: [], counties: [] }
  };
  const markup = vm.runInContext('customLocationMetadata(rarityRetryFixture)', context);
  assert.ok(markup.includes('data-rarity-appraise-id="poi_spirit_falls"'));
  assert.ok(markup.includes('Check rarity again'));
  assert.ok(markup.includes('Rarity: Uncharted'));
  const fallbackTier = vm.runInContext('CoordinateLookups.categoryForOpenData(3, null)', context);
  context.rarityRetryFixture.elevation = { meters: 129, feet: 423 };
  context.rarityRetryFixture.rarity = {
    placeName: 'OSM vicinity (not a matched place)', searchedName: 'Spirit Falls',
    reviewCount: null, popularityScore: 3, rarityTier: fallbackTier,
    matchedLat: 47.8, matchedLng: -123.4,
    nearestHighwayKm: null, cached: false, source: 'OpenStreetMap contributors (ODbL)'
  };
  context.rarityRetryFixture.rarityTier = fallbackTier;
  const fallbackMarkup = vm.runInContext('customLocationMetadata(rarityRetryFixture)', context);
  assert.ok(fallbackMarkup.includes('Check rarity again'));
  delete context.rarityRetryFixture;
});
check('Cabinet of Curiosities sorts appraised visits by rarity and its chips filter tiers', () => {
  const savedState = vm.runInContext(
    '({parks:PARKS,pins:AppState.pins,customPois:AppState.customPois,parkRarity:AppState.parkRarity})',
    context
  );
  const savedFilter = vm.runInContext('cabinetRarityFilter', context);
  context.cabinetFixture = {
    parks: [
      { id: 'cabinet-park', name: 'Quiet Park', lat: 10, lng: 10, state: 'Oregon', biomes: [], states: [] },
      { id: 'cabinet-tourist-park', name: 'Popular Park', lat: 11, lng: 11, country: 'Italy', biomes: [], states: [] }
    ],
    pins: { 'cabinet-park': 'v', 'cabinet-tourist-park': 'l' },
    parkRarity: {
      'cabinet-park': { rarity: null, rarityTier: 'Uncharted' },
      'cabinet-tourist-park': { rarity: null, rarityTier: 'Tourist Trap' }
    },
    pois: [
      { id: 'poi_hidden', name: 'Hidden Cove', status: 'v', lat: 12, lng: 12, state: 'Maine',
        political: { countries: [], states: [], counties: [] }, ecoregions: [], biomes: [],
        rarityTier: 'Hidden Gem', rarity: { placeName: 'Hidden Cove', reviewCount: 10, popularityScore: 10,
          rarityTier: 'Hidden Gem', matchedLat: 12, matchedLng: 12, nearestHighwayKm: null,
          cached: false, source: 'Test provider' } },
      { id: 'poi_uncharted', name: 'Uncharted Pool', status: 'l', lat: 13, lng: 13, state: 'Alaska',
        political: { countries: [], states: [], counties: [] }, ecoregions: [], biomes: [],
        rarityTier: 'Uncharted', rarity: { placeName: 'Uncharted Pool', reviewCount: 4, popularityScore: 4,
          rarityTier: 'Uncharted', matchedLat: 13, matchedLng: 13, nearestHighwayKm: null,
          cached: false, source: 'Test provider' } },
      { id: 'poi_wishlist', name: 'Unvisited Wish', status: 'w', lat: 14, lng: 14,
        rarityTier: 'Deep Cut', rarity: { reviewCount: 30, popularityScore: 30, rarityTier: 'Deep Cut' } }
    ]
  };
  context.cabinetTestStats = {
    metadataProgress: { rarityEntities: [
      { kind: 'poi', tier: 'Uncharted' },
      { kind: 'place', tier: 'Hidden Gem' },
      { kind: 'park', tier: 'Tourist Trap' }
    ] }
  };
  context.cabinetOriginalRenderer = vm.runInContext('renderCabinetOfCuriosities', context);
  try {
    vm.runInContext(`
      PARKS=cabinetFixture.parks;
      AppState.pins=cabinetFixture.pins;
      AppState.parkRarity=cabinetFixture.parkRarity;
      AppState.customPois=cabinetFixture.pois;
      cabinetRarityFilter='all';
      renderCabinetOfCuriosities(cabinetTestStats);
      renderCabinetOfCuriosities=()=>cabinetOriginalRenderer(cabinetTestStats);
    `, context);
    const cards = element('rareDiscoveriesContainer').innerHTML;
    const uncharted = cards.indexOf('Uncharted Pool');
    const hidden = cards.indexOf('Hidden Cove');
    const park = cards.indexOf('Quiet Park');
    const tourist = cards.indexOf('Popular Park');
    assert.ok(uncharted >= 0 && uncharted < park && park < hidden && hidden < tourist);
    assert.ok(!cards.includes('Unvisited Wish'));
    assert.ok(cards.includes('+35 Wayfarer Coins'));
    assert.equal(element('rareDiscoveryCoins').textContent, '65');
    const hiddenFilter = { dataset: { cabinetRarity: 'Hidden Gem' } };
    element('rareDiscoveryFilters').handlers.click({ target: { closest: () => hiddenFilter } });
    const filtered = element('rareDiscoveriesContainer').innerHTML;
    assert.ok(filtered.includes('Hidden Cove'));
    assert.ok(!filtered.includes('Uncharted Pool'));
    assert.ok(!filtered.includes('Popular Park'));
  } finally {
    context.cabinetSavedState = savedState;
    vm.runInContext(`
      const cabinetRestoreState=cabinetSavedState;
      PARKS=cabinetRestoreState.parks; AppState.pins=cabinetRestoreState.pins;
      AppState.customPois=cabinetRestoreState.customPois; AppState.parkRarity=cabinetRestoreState.parkRarity;
      cabinetRarityFilter=${JSON.stringify(savedFilter)};
      renderCabinetOfCuriosities=cabinetOriginalRenderer;
      delete globalThis.cabinetSavedState;
    `, context);
    delete context.cabinetFixture;
    delete context.cabinetTestStats;
    delete context.cabinetOriginalRenderer;
  }
});
check('Travel Ledger filters by rarity and sorts rare-first with unknown tiers last', () => {
  const savedState = vm.runInContext(
    '({parks:PARKS,pins:AppState.pins,customPois:AppState.customPois,parkRarity:AppState.parkRarity})',
    context
  );
  const previousRenderCityMatches = vm.runInContext('renderBucketCityMatches', context);
  context.bucketRarityFixture = {
    parks: [
      { id: 'ledger-tourist', name: 'Popular Park', lat: 10, lng: 10, state: 'Oregon', biomes: [], states: [] },
      { id: 'ledger-uncharted', name: 'Quiet Park', lat: 11, lng: 11, state: 'Alaska', biomes: [], states: [] }
    ],
    pois: [{
      id: 'poi_ledger_hidden', name: 'Hidden Cove', status: 'v', lat: 12, lng: 12,
      political: { countries: [], states: [], counties: [] }, ecoregions: [], biomes: [],
      elevation: { meters: 0, feet: 0 },
      rarityTier: 'Hidden Gem', rarity: { method: 'provider-review-count',
        placeName: 'Hidden Cove', reviewCount: 10, popularityScore: 10,
        rarityTier: 'Hidden Gem', matchedLat: 12, matchedLng: 12, nearestHighwayKm: null,
        cached: false, source: 'Test provider' }
    }]
  };
  try {
    vm.runInContext(`
      PARKS=bucketRarityFixture.parks;
      AppState.pins={'ledger-tourist':'v','ledger-uncharted':'v'};
      AppState.parkRarity={
        'ledger-tourist':{rarity:null,rarityTier:'Tourist Trap'},
        'ledger-uncharted':{rarity:null,rarityTier:'Uncharted'}
      };
      AppState.customPois=bucketRarityFixture.pois;
      renderBucketCityMatches=()=>{};
      bucketPage=0; bucketFilterKey=null;
    `, context);
    element('bucketSearch').value = '';
    element('bucketFilterStatus').value = 'all';
    element('bucketFilterType').value = 'all';
    element('bucketFilterRarity').value = 'rare-first';
    element('bucketFilterRarity').handlers.change();
    let cards = element('bucketListGrid').innerHTML;
    assert.ok(cards.indexOf('Quiet Park') < cards.indexOf('Hidden Cove'));
    assert.ok(cards.indexOf('Hidden Cove') < cards.indexOf('Popular Park'));
    element('bucketFilterRarity').value = 'Hidden Gem';
    element('bucketFilterRarity').handlers.change();
    cards = element('bucketListGrid').innerHTML;
    assert.ok(cards.includes('Hidden Cove'));
    assert.ok(!cards.includes('Quiet Park'));
    assert.equal(element('bucketResultsCount').textContent, '1 / 3 destinations match · Showing 1–1');
  } finally {
    context.bucketSavedState = savedState;
    context.previousBucketCityMatches = previousRenderCityMatches;
    vm.runInContext(`
      const bucketRestoreState=bucketSavedState;
      PARKS=bucketRestoreState.parks; AppState.pins=bucketRestoreState.pins;
      AppState.customPois=bucketRestoreState.customPois; AppState.parkRarity=bucketRestoreState.parkRarity;
      renderBucketCityMatches=previousBucketCityMatches;
      bucketPage=0; bucketFilterKey=null;
      delete globalThis.bucketSavedState; delete globalThis.previousBucketCityMatches;
    `, context);
    element('bucketFilterRarity').value = 'all';
    delete context.bucketRarityFixture;
  }
});
await checkAsync('rarity resolution uses shared cache fallback and announces the Field Appraisal rewards', async () => {
  const savedState = vm.runInContext('AppState.customPois', context);
  const originalFetch = context.fetch;
  const originalHelpers = vm.runInContext(`({
    cachedRarity:CoordinateLookups.cachedRarity,
    lookupRarityWithFallback:CoordinateLookups.lookupRarityWithFallback,
    cacheRarity:CoordinateLookups.cacheRarity,
    commitLedger, updateAllUI, rarityLookupOperations: new Map(rarityLookupOperations)
  })`, context);
  const rarity = {
    placeName: "Devil's Punchbowl", reviewCount: 19, popularityScore: 19,
    rarityTier: 'Hidden Gem', matchedLat: 41.89, matchedLng: 12.49,
    nearestHighwayKm: 29.6, cached: false,
    source: 'Google Places API (New) + OpenStreetMap contributors (ODbL)',
    searchedName: "Devil's Punchbowl"
  };
  const requests = [];
  let sharedRow = null;
  context.appraisalProviderLookupCount = 0;
  context.appraisalSearchName = '';
  context.appraisalTestPoi = {
    id: 'poi_appraisal', name: "Devil's Punchbowl", status: 'v', lat: 41.89, lng: 12.49,
    rarity: null, rarityTier: 'Uncharted'
  };
  context.fetch = async (url, options = {}) => {
    requests.push({ url, options });
    if (options.method === 'POST') {
      sharedRow = JSON.parse(options.body)[0];
      return { ok: true, status: 204 };
    }
    return { ok: true, status: 200, json: async () => sharedRow ? [sharedRow] : [] };
  };
  context.appraisalRarity = rarity;
  try {
    vm.runInContext(`
      AppState.customPois=[appraisalTestPoi];
      CoordinateLookups.cachedRarity=()=>null;
      CoordinateLookups.lookupRarityWithFallback=async(_lat,_lng,options)=>{
        appraisalProviderLookupCount++; appraisalSearchName=options.placeName; return appraisalRarity;
      };
      CoordinateLookups.cacheRarity=(_lat,_lng,value)=>value;
      commitLedger=operation=>operation();
      updateAllUI=()=>{};
      rarityLookupOperations.clear();
    `, context);
    assert.equal(vm.runInContext('AppState.viewOnly', context), false);
    assert.equal(vm.runInContext('AppState.customPois[0].id', context), 'poi_appraisal');
    assert.equal(vm.runInContext('AppState.customPois[0].rarity', context), null);
    await vm.runInContext("enrichCustomPoiRarity('poi_appraisal')", context);
    assert.equal(requests.filter(request => request.options.method === 'POST').length, 1);
    assert.ok(requests.some(request => request.url.includes('cartovella_rarity_cache')));
    const shared = await vm.runInContext(`lookupCachedOrSharedRarity(41.89,12.49,"Devil's Punchbowl")`, context);
    assert.equal(shared.rarityTier, 'Hidden Gem');
    assert.equal(shared.cached, true);
    assert.equal(sharedRow.rarity_tier, 'Hidden Gem');
    assert.equal(sharedRow.coord_key,
      vm.runInContext(`CoordinateLookups.rarityCacheKey(41.89,12.49,"Devil's Punchbowl")`, context));
    assert.equal(element('toastTitle').textContent, "🔮 Field Appraisal: Devil's Punchbowl");
    assert.ok(element('toastMsg').textContent.includes('Hidden Gem'));
    assert.ok(element('toastMsg').textContent.includes('19 reviews'));
    assert.ok(element('toastMsg').textContent.includes('18.4 mi from nearest highway'));
    assert.ok(element('toastMsg').textContent.includes('+30 Wayfarer Coins · +25 XP'));
    assert.equal(context.appraisalProviderLookupCount, 1);
    assert.equal(context.appraisalSearchName, "Devil's Punchbowl");
  } finally {
    context.appraisalSavedState = savedState;
    context.originalAppraisalFetch = originalFetch;
    context.originalAppraisalHelpers = originalHelpers;
    vm.runInContext(`
      AppState.customPois=appraisalSavedState;
      fetch=originalAppraisalFetch;
      CoordinateLookups.cachedRarity=originalAppraisalHelpers.cachedRarity;
      CoordinateLookups.lookupRarityWithFallback=originalAppraisalHelpers.lookupRarityWithFallback;
      CoordinateLookups.cacheRarity=originalAppraisalHelpers.cacheRarity;
      commitLedger=originalAppraisalHelpers.commitLedger;
      updateAllUI=originalAppraisalHelpers.updateAllUI;
      rarityLookupOperations.clear();
      for (const [key, operation] of originalAppraisalHelpers.rarityLookupOperations) {
        rarityLookupOperations.set(key, operation);
      }
      delete globalThis.appraisalSavedState;
      delete globalThis.originalAppraisalFetch;
      delete globalThis.originalAppraisalHelpers;
    `, context);
    delete context.appraisalTestPoi;
    delete context.appraisalRarity;
    delete context.appraisalProviderLookupCount;
    delete context.appraisalSearchName;
  }
});
check('transited destinations clear exactly 60 percent of visited aura radius without visited stats', () => {
  vm.runInContext("AppState.pins={test:'t'};AppState.regions={};AppState.counties={}", context);
  context.fogOperations.length = 0;
  vm.runInContext('drawFogOfWar()', context);
  const radius = context.fogOperations.find(operation => operation[0] === 'arc')[3];
  assert.equal(radius, vm.runInContext('calculatePixelRadius(37,85*0.6)', context));
  assert.equal(vm.runInContext('calculateStats().visitedParks.length', context), 0);
  assert.equal(vm.runInContext('calculateStats().statesCount', context), 0);
  vm.runInContext("AppState.pins.test='l'", context);
  assert.equal(vm.runInContext('calculateStats().visitedParks.length', context), 1);
});
check('lived pin cannot be manually cleared or downgraded', () => {
  vm.runInContext("setPinStatus('test','v');setPinStatus('test','un')", context);
  assert.equal(vm.runInContext('AppState.pins.test', context), 'l');
});
check('manual county marks reveal the entire county only for explored tiers', () => {
  vm.runInContext(`
    PARKS=[]; AppState.pins={}; AppState.counties={};
    countyFeaturesById['06073']={geometry:{type:'Polygon',coordinates:[[[-120,37],[-119,37],[-119,38],[-120,37]]]}};
  `, context);
  for (const tier of ['un', 'w', 't', 'v', 'l']) {
    context.fogOperations.length = 0;
    vm.runInContext(`AppState.counties={'06073':'${tier}'};drawFogOfWar()`, context);
    assert.equal(context.fogOperations.filter(op => op[0] === 'polygonFill' && op[1] === 'evenodd').length,
      ['t','v','l'].includes(tier) ? 1 : 0);
  }
  vm.runInContext("AppState.counties={}",context);
});
check('international subdivision status tiers reveal the matching subdivision polygon in Fog of War', () => {
  vm.runInContext(`
    countyFeaturesById['CAN:ON-01']={geometry:{type:'Polygon',coordinates:[
      [[-80,43],[-79,43],[-79,44],[-80,43]]
    ]}};
  `, context);
    try {
    for (const tier of ['w', 't', 'v', 'l']) {
      context.fogOperations.length = 0;
      vm.runInContext(`AppState.counties={'CAN:ON-01':'${tier}'};drawFogOfWar()`, context);
      assert.equal(context.fogOperations.filter(op => op[0] === 'polygonFill' && op[1] === 'evenodd').length,
        ['t', 'v', 'l'].includes(tier) ? 1 : 0);
    }
  } finally {
    vm.runInContext("AppState.counties={};delete countyFeaturesById['CAN:ON-01']", context);
  }
});
check('county completion counts only visited/lived loaded FIPS records, never transits or unknown IDs', () => {
  vm.runInContext(`
    countyGeoJson=[{id:'06073'},{id:'06065'},{id:'06001'},{id:'06059'}];
    AppState.counties={'06073':'l','06065':'v','06001':'t','06059':'w','99999':'v','CAN:ON-01':'v'};
  `, context);
  assert.equal(vm.runInContext('calculateStats().countiesCount', context), 2);
  assert.equal(vm.runInContext('calculateStats().countyTotal', context), 4);
  vm.runInContext('countyGeoJson=null;AppState.counties={"06073":"l"}', context);
});
check('visited international subdivisions inherit their predominant terrestrial biome', () => {
  const subdivisionId = 'CAN:ON-01';
  const subdivision = {
    type: 'Feature', id: subdivisionId, properties: {
      name: 'Ontario', country: 'Canada', isoA3: 'CAN', region: 'Ontario'
    }, geometry: { type: 'Polygon', coordinates: [[
      [0, 0], [10, 0], [10, 10], [0, 10], [0, 0]
    ]] }
  };
  const regions = [
    { ...subdivision, id: undefined, properties: { ECO_ID: 1, ECO_NAME: 'Western biome', BIOME_NUM: 5, REALM: 'Nearctic' },
      geometry: { type: 'Polygon', coordinates: [[[0,0],[7,0],[7,10],[0,10],[0,0]]] } },
    { ...subdivision, id: undefined, properties: { ECO_ID: 2, ECO_NAME: 'Eastern biome', BIOME_NUM: 12, REALM: 'Nearctic' },
      geometry: { type: 'Polygon', coordinates: [[[7,0],[10,0],[10,10],[7,10],[7,0]]] } }
  ];
  context.subdivisionBiomeFeature = subdivision;
  context.subdivisionBiomeIndexes = coordinateLookups.indexFeatures(regions, d3Geo);
  const originalD3 = context.d3;
  context.d3 = { ...d3Geo, geoContains: d3Geo.geoContains };
  vm.runInContext(`
    globalThis.subdivisionBiomeSaved = {
      coordinateIndexes, cache: countyBiomeCache['CAN:ON-01'],
      cacheHadEntry: Object.hasOwn(countyBiomeCache, 'CAN:ON-01'), statsCache,
      countyFeature: countyFeaturesById['CAN:ON-01'], state: { ...AppState }
    };
    coordinateIndexes = { ecoregions: subdivisionBiomeIndexes };
    countyFeaturesById['CAN:ON-01'] = subdivisionBiomeFeature;
    delete countyBiomeCache['CAN:ON-01'];
    AppState.customPois = []; AppState.expeditions = []; AppState.homeBase = null;
    AppState.pins = {}; AppState.regions = {}; AppState.counties = { 'CAN:ON-01': 'v' };
    statsCache = null;
  `, context);
  try {
    assert.equal(vm.runInContext("countyBiome('CAN:ON-01')", context), '5');
    assert.ok(vm.runInContext("calculateStats().biomesSet.has('5')", context));
  } finally {
    vm.runInContext(`
      coordinateIndexes = subdivisionBiomeSaved.coordinateIndexes;
      statsCache = subdivisionBiomeSaved.statsCache;
      if (subdivisionBiomeSaved.cacheHadEntry) countyBiomeCache['CAN:ON-01'] = subdivisionBiomeSaved.cache;
      else delete countyBiomeCache['CAN:ON-01'];
      if (subdivisionBiomeSaved.countyFeature) countyFeaturesById['CAN:ON-01'] = subdivisionBiomeSaved.countyFeature;
      else delete countyFeaturesById['CAN:ON-01'];
      Object.assign(AppState, subdivisionBiomeSaved.state);
      delete globalThis.subdivisionBiomeSaved;
    `, context);
    context.d3 = originalD3;
    delete context.subdivisionBiomeFeature;
    delete context.subdivisionBiomeIndexes;
  }
});
{
  const ring = [[-81,43],[-79,43],[-79,45],[-81,45],[-81,43]];
  const admin1 = {
    type: 'Feature', id: 'CAN:ONT',
    properties: { name: 'Ontario', country: 'Canada', isoA3: 'CAN', region: 'Ontario' },
    geometry: { type: 'Polygon', coordinates: [ring] }
  };
  const admin2 = {
    type: 'Feature', id: 'CAN:CD-ON',
    properties: { name: 'Ottawa Division', country: 'CAN' },
    geometry: { type: 'Polygon', coordinates: [[[-80.8,43.2],[-80.2,43.2],[-80.2,43.8],[-80.8,43.8],[-80.8,43.2]]] }
  };
  const unrelated = {
    type: 'Feature', id: '01001', properties: { name: 'Autauga' },
    geometry: { type: 'Polygon', coordinates: [[[0,0],[1,0],[1,1],[0,1],[0,0]]] }
  };
  const ecoregionRing = [[-82,42],[-78,42],[-78,46],[-82,46],[-82,42]];
  const ecoregionTopology = {
    type: 'Topology',
    metadata: { source: ecoregions.SOURCE, license: 'CC-BY-4.0', version: 1, sourceSha256: 'test-source-hash' },
    arcs: [ecoregionRing],
    objects: { ecoregions: { type: 'GeometryCollection', geometries: Array.from({ length: 800 }, (_, index) => ({
      type: 'Polygon', arcs: [[0]],
      properties: { ECO_ID: index + 1, ECO_NAME: 'Test region', BIOME_NUM: 5, REALM: 'Nearctic' }
    })) } }
  };
  const mangroveTopology = {
    type: 'Topology',
    metadata: { source: ecoregions.SOURCE, license: 'CC-BY-4.0', version: 1, sourceSha256: 'test-source-hash', biome: 14 },
    arcs: [ecoregionRing],
    objects: { mangroves: { type: 'GeometryCollection', geometries: [{
      type: 'Polygon', arcs: [[0]],
      properties: { ECO_ID: 9001, ECO_NAME: 'Test mangrove', BIOME_NUM: 14, REALM: 'Nearctic' }
    }] } }
  };
  const stateRing = [[[0,0],[1,0],[1,1],[0,1],[0,0]]];
  const savedFetch = context.fetch;
  const savedTimeout = context.setTimeout;
  const savedTopojson = context.topojson;
  const savedD3 = context.d3;
  context.fetch = async url => ({
    ok: true, json: async () => url.includes('mangroves') ? mangroveTopology : ecoregionTopology
  });
  context.setTimeout = callback => { queueMicrotask(callback); return 1; };
  context.topojson = { feature: decodeTopology };
  context.backfillAdmin1 = admin1;
  context.backfillAdmin2 = admin2;
  context.backfillUsCounty = unrelated;
  context.backfillWorldCountry = {
    type: 'Feature', id: 'CAN', properties: { name: 'Canada' },
    geometry: { type: 'Polygon', coordinates: [ecoregionRing] }
  };
  context.backfillUsState = {
    type: 'Feature', id: '01', properties: { name: 'Alabama' },
    geometry: { type: 'Polygon', coordinates: stateRing }
  };
  context.backfillEcoregionTopology = ecoregionTopology;
  context.d3 = { ...d3Geo };
  vm.runInContext(`
    globalThis.admin2BackfillSaved = {
      coordinateIndexes, countyRegionCache, worldGeoJson,
      usaRegionGeoJson, countyGeoJson, worldSubdivisionGeoJson, worldAdmin2GeoJson,
      internationalCountyGeoJson, biomeCache: { ...countyBiomeCache }, biomeSignature: countyBiomeSignature,
      parks: PARKS, state: { ...AppState }, saveState, drawFogOfWar, punchFogPolygon,
      timeout: globalThis.setTimeout, features: {
        admin1: countyFeaturesById['CAN:ONT'], admin2: countyFeaturesById['CAN:CD-ON'],
        usCounty: countyFeaturesById['01001']
      }
    };
    worldGeoJson = [backfillWorldCountry];
    usaRegionGeoJson = [backfillUsState];
    countyGeoJson = [backfillUsCounty];
    worldSubdivisionGeoJson = [backfillAdmin1];
    worldAdmin2GeoJson = [backfillAdmin2];
    internationalCountyGeoJson = CoordinateLookups.countyEquivalentFeatures(worldSubdivisionGeoJson, worldAdmin2GeoJson);
    countyFeaturesById['01001'] = backfillUsCounty;
    countyFeaturesById['CAN:CD-ON'] = backfillAdmin2;
    delete countyFeaturesById['CAN:ONT'];
    countyRegionCache = null;
    PARKS = [];
    Object.assign(AppState, {
      customPois: [{
        id: 'poi_ottawa', name: 'Ottawa', lat: 43.5, lng: -80.5, status: 'v',
        political: { countries: ['Canada'], states: [], counties: [{ id: 'CAN:ONT', name: 'Ontario' }] },
        biomes: [], elevationFt: null
      }],
      expeditions: [{
        id: 'trip_canada', name: 'Ontario road trip', startDate: '2026-01-01', endDate: '2026-01-02',
        routeCoords: [[43.5,-80.5],[43.7,-80.4]], routeStops: [
          { kind: 'place', id: 'start', name: 'Start', coords: [43.5,-80.5] },
          { kind: 'place', id: 'end', name: 'End', coords: [43.7,-80.4] }
        ],
        routeLegs: [{
          mode: 'road', routeCoords: [[43.5,-80.5],[43.7,-80.4]], countyIds: ['CAN:ONT']
        }],
        countyIds: ['CAN:ONT'], parkIds: [], customPoiIds: [], minElevationFt: null, maxElevationFt: null
      }],
      pins: {}, regions: {}, counties: {}, homeBase: null, expeditionPromotions: {},
      statusOverrides: { pins: {}, regions: {}, counties: {}, nationalParks: {} }, viewOnly: false
    });
    globalThis.backfillSaveCalls = 0;
    globalThis.backfillFogCalls = 0;
    saveState = () => { backfillSaveCalls++; };
    drawFogOfWar = () => { backfillFogCalls++; };
`, context);
  try {
    await vm.runInContext('loadCoordinateGeography()', context);
    check('loading coordinate geography backfills saved trips with Admin-2 IDs and excludes coarse province fog', () => {
      assert.equal(vm.runInContext("AppState.customPois[0].political.counties.some(value => value.id === 'CAN:CD-ON')", context), true);
      assert.equal(vm.runInContext("AppState.customPois[0].political.counties.some(value => value.id === 'CAN:ONT')", context), true);
      assert.equal(vm.runInContext("AppState.customPois[0].political.admin1[0].id", context), 'CAN:ONT');
      assert.equal(vm.runInContext("AppState.expeditions[0].routeLegs[0].countyIds.includes('CAN:CD-ON')", context), true);
      assert.equal(vm.runInContext("AppState.expeditions[0].countyIds.includes('CAN:CD-ON')", context), true);
      assert.equal(vm.runInContext("AppState.counties['CAN:CD-ON']", context), 'v');
      assert.equal(vm.runInContext("AppState.regions['s:CAN:ONT']", context), 'v');
      assert.equal(vm.runInContext("coordinateIndexes.counties.some(item => item.feature.id === 'CAN:ONT')", context), false);
      assert.equal(JSON.stringify(vm.runInContext(
        "CoordinateLookups.biomeRegion(43.5, -80.5, coordinateIndexes.ecoregions, d3.geoContains, coordinateIndexes.mangroves).biomes", context
      )), '["14"]');
      assert.equal(vm.runInContext('coordinateIndexes.mangroves.length', context), 1);
      assert.equal(vm.runInContext("countyFeaturesById['CAN:ONT']", context), undefined);
      assert.equal(vm.runInContext('backfillSaveCalls', context), 1);
      assert.equal(vm.runInContext('backfillFogCalls', context), 1);
    });
    context.backfillPunches = [];
    vm.runInContext(`
      punchFogPolygon = geometry => backfillPunches.push(geometry);
      punchCountyFog(Object.keys(AppState.counties).filter(id => countyFeaturesById[id]));
    `, context);
    check('retroactively visited Canada trip punches only its matched Admin-2 polygon', () => {
      assert.equal(context.backfillPunches.length, 1);
      assert.equal(JSON.stringify(context.backfillPunches[0]), JSON.stringify(admin2.geometry));
    });
  } finally {
    context.fetch = savedFetch;
    context.setTimeout = savedTimeout;
    context.topojson = savedTopojson;
    context.d3 = savedD3;
    vm.runInContext(`
      coordinateIndexes = admin2BackfillSaved.coordinateIndexes;
      countyRegionCache = admin2BackfillSaved.countyRegionCache;
      worldGeoJson = admin2BackfillSaved.worldGeoJson;
      usaRegionGeoJson = admin2BackfillSaved.usaRegionGeoJson;
      countyGeoJson = admin2BackfillSaved.countyGeoJson;
      worldSubdivisionGeoJson = admin2BackfillSaved.worldSubdivisionGeoJson;
      worldAdmin2GeoJson = admin2BackfillSaved.worldAdmin2GeoJson;
      internationalCountyGeoJson = admin2BackfillSaved.internationalCountyGeoJson;
      PARKS = admin2BackfillSaved.parks;
      coordinateCacheIndexes = null;
      politicalCache.clear();
      biomeCache.clear();
      Object.keys(countyBiomeCache).forEach(key => delete countyBiomeCache[key]);
      Object.assign(countyBiomeCache, admin2BackfillSaved.biomeCache);
      countyBiomeSignature = admin2BackfillSaved.biomeSignature;
      statsCache = null;
      Object.assign(AppState, admin2BackfillSaved.state);
      for (const [id, feature] of Object.entries({
        'CAN:ONT': admin2BackfillSaved.features.admin1,
        'CAN:CD-ON': admin2BackfillSaved.features.admin2,
        '01001': admin2BackfillSaved.features.usCounty
      })) {
        if (feature) countyFeaturesById[id] = feature;
        else delete countyFeaturesById[id];
      }
      saveState = admin2BackfillSaved.saveState;
      drawFogOfWar = admin2BackfillSaved.drawFogOfWar;
      punchFogPolygon = admin2BackfillSaved.punchFogPolygon;
      globalThis.setTimeout = admin2BackfillSaved.timeout;
      delete globalThis.admin2BackfillSaved;
      delete globalThis.backfillSaveCalls;
      delete globalThis.backfillFogCalls;
      delete globalThis.backfillPunches;
`, context);
    delete context.backfillAdmin1;
    delete context.backfillAdmin2;
    delete context.backfillUsCounty;
    delete context.backfillWorldCountry;
    delete context.backfillUsState;
    delete context.backfillEcoregionTopology;
  }
}
check('visited county polygons credit their cached predominant biome without crediting transit or wishlist counties', () => {
  vm.runInContext(`
    AppState.customPois=[];AppState.expeditions=[];AppState.homeBase=null;AppState.pins={};AppState.regions={};
    AppState.counties={'06073':'v','06065':'t','06059':'w'};
    countyBiomeCache['06073']='5';
    countyBiomeCache['06065']='12';
    countyBiomeCache['06059']='9';
    statsCache=null;
  `, context);
  assert.deepEqual(
    JSON.parse(vm.runInContext('JSON.stringify([...calculateStats().biomesSet].sort())', context)),
    ['5']
  );
  vm.runInContext(`
    AppState.counties={'06073':'l'};
    delete countyBiomeCache['06073'];
    delete countyBiomeCache['06065'];
    delete countyBiomeCache['06059'];
    statsCache=null;
  `, context);
});
check('Citadel onboarding starts hidden, offers passport import, and county biomes resolve lazily', () => {
  assert.match(html, /<div id="homeBaseModal"[^>]*class="hidden /);
  assert.ok(html.includes('id="btnHomeSignIn"'));
  assert.ok(html.includes('id="btnHomeImport"'));
  assert.ok(!html.includes('buildCountyBiomeCache'));
  const startup = html.slice(html.indexOf("window.addEventListener('DOMContentLoaded'"));
  assert.ok(startup.indexOf('openHomeModal()') < startup.indexOf('startApp()'),
    'onboarding must be decided from saved state before datasets load');
  vm.runInContext(`
    statsCache=null;
    AppState.counties={'06073':'v'};
    var lazyBiomeIndexes = coordinateIndexes;
    coordinateIndexes = null;
  `, context);
  assert.equal(vm.runInContext("countyBiome('06073')", context), null);
  assert.equal(vm.runInContext("Object.hasOwn(countyBiomeCache,'06073')", context), false,
    'missing geography must not memoize a null biome');
  vm.runInContext("countyBiomeCache['06073']='7'", context);
  assert.equal(vm.runInContext("countyBiome('06073')", context), '7');
  vm.runInContext(`
    delete countyBiomeCache['06073'];
    coordinateIndexes = lazyBiomeIndexes;
    AppState.counties={'06073':'l'};
    statsCache=null;
  `, context);
});
context.testExpedition = {
  id: 'exp_test', name: '<script>Trip</script>', startDate: '2026-09-01', endDate: '2026-09-01',
  transitTags: ['awd', 'ferry'], purposeTags: ['photography'],
  countyIds: ['06073'], parkIds: [], customPoiIds: [],
  routeCoords: [[37,-120],[38,-119]], minElevationFt: -100, maxElevationFt: 11000
};
vm.runInContext('addExpedition(testExpedition);renderPassportView();renderExpeditionHistory()', context);
vm.runInContext(`
  globalThis.travelBiomeRenderSaved = { cachedBiomeAt, BIOMES, statsCache };
  cachedBiomeAt = lat => lat < 37.5 ? ['5'] : ['14'];
  BIOMES = Ecoregions.biomeDefinitions();
  statsCache = null;
  renderExpeditionHistory();
  cachedBiomeAt = travelBiomeRenderSaved.cachedBiomeAt;
  BIOMES = travelBiomeRenderSaved.BIOMES;
  statsCache = travelBiomeRenderSaved.statsCache;
  delete globalThis.travelBiomeRenderSaved;
`, context);
check('expedition history escapes names, shows date/elevation/tags and starts metadata badges', () => {
  const history = element('travelLogFeed').innerHTML;
  assert.ok(history.includes('&lt;script&gt;Trip&lt;/script&gt;'));
  assert.ok(history.includes('2026-09-01'));
  assert.ok(history.includes('-100 to 11,000 ft'));
  assert.ok(history.includes('AWD/Off-Road'));
  assert.ok(!history.includes('Photography'));
  assert.ok(history.includes('data-trip-biomes'));
  assert.ok(history.includes('src="assets/icons/temperate-coniferous-icon.svg"'));
  assert.ok(history.includes('src="assets/icons/mangrove-icon.svg"'));
  assert.ok(history.includes('class="inline-flex items-start gap-1 px-2 py-0.5 rounded-full text-[11px]'));
  assert.ok(history.includes('Temperate Conifer Forests'));
  assert.ok(history.includes('Mangroves'));
  const achievements = element('achievementsContainer').innerHTML;
  assert.ok(achievements.includes('Under Pressure'));
  assert.ok(achievements.includes('Thin Air'));
  assert.ok(achievements.includes('value="1" max="5"'));
});
check('editable travel logs expose a two-step delete confirmation', () => {
  const history = element('travelLogFeed').innerHTML;
  assert.match(history, /data-sharing-field="enabled"[^>]*>[\s\S]*?Share this trip publicly/);
  assert.doesNotMatch(history, /data-sharing-field="enabled"[^>]*checked/,
    'legacy trips default to private');
  assert.match(history, /data-delete-expedition="exp_test"[^>]*>Delete trip<\/button>/);
  assert.doesNotMatch(history, /data-confirm-delete-expedition="exp_test"/);
});
const feed = element('travelLogFeed');
const originalFeedQuerySelectorAll = feed.querySelectorAll;
const travelLogActionButtons = new Map();
feed.querySelectorAll = selector => {
  if (selector === '[data-sharing-trip]') {
    const controls = [...feed.innerHTML.matchAll(
      /<input type="checkbox"(?=[^>]*data-sharing-trip="([^"]+)")(?=[^>]*data-sharing-field="([^"]+)")([^>]*)>/g
    )];
    return controls.map(match => {
      const [, trip, sharingField, attributes] = match;
      const photo = /data-sharing-photo="([^"]+)"/.exec(attributes)?.[1];
      const key = `${selector}:${trip}:${sharingField}:${photo || ''}`;
      if (!travelLogActionButtons.has(key)) {
        travelLogActionButtons.set(key, {
          dataset: {
            sharingTrip: trip, sharingField,
            ...(photo === undefined ? {} : { sharingPhoto: photo })
          },
          checked: /\schecked(?:\s|>)/.test(attributes),
          disabled: /\sdisabled(?:\s|>)/.test(attributes),
          handlers: {},
          addEventListener(name, handler) { this.handlers[name] = handler; },
          focus() { this.focused = true; }
        });
      }
      return travelLogActionButtons.get(key);
    });
  }
  const selectors = {
    '[data-delete-expedition]': ['data-delete-expedition', 'deleteExpedition'],
    '[data-confirm-delete-expedition]': ['data-confirm-delete-expedition', 'confirmDeleteExpedition'],
    '[data-cancel-delete-expedition]': ['data-cancel-delete-expedition', 'cancelDeleteExpedition']
  };
  const [attribute, field] = selectors[selector] || [];
  if (!attribute) return [];
  return [...feed.innerHTML.matchAll(new RegExp(`${attribute}="([^"]+)"`, 'g'))]
    .map(match => {
      const key = `${selector}:${match[1]}`;
      if (!travelLogActionButtons.has(key)) {
        travelLogActionButtons.set(key, {
          dataset: { [field]: match[1] }, handlers: {},
          addEventListener(name, handler) { this.handlers[name] = handler; },
          focus() { this.focused = true; }
        });
      }
      return travelLogActionButtons.get(key);
    });
};
context.renderExpeditionHistory();
check('trip-sharing checkbox changes update in place without rerendering or moving focus', () => {
  const originalRenderer = context.renderExpeditionHistory;
  let renderCount = 0;
  context.renderExpeditionHistory = () => {
    renderCount++;
    originalRenderer();
  };
  const controls = feed.querySelectorAll('[data-sharing-trip]')
    .filter(control => control.dataset.sharingTrip === 'exp_test');
  const enabled = controls.find(control => control.dataset.sharingField === 'enabled');
  const details = controls.find(control => control.dataset.sharingField === 'includeDetails');
  assert.ok(enabled && details);
  enabled.checked = true;
  enabled.handlers.change();
  assert.equal(vm.runInContext(
    "AppState.expeditions.find(expedition=>expedition.id==='exp_test').publicSharing.enabled",
    context), true);
  assert.equal(details.disabled, false);
  assert.equal(renderCount, 0);
  assert.equal(enabled.focused, undefined);
  enabled.checked = false;
  enabled.handlers.change();
  assert.equal(vm.runInContext(
    "AppState.expeditions.find(expedition=>expedition.id==='exp_test').publicSharing.enabled",
    context), false);
  assert.equal(details.disabled, true);
  assert.equal(renderCount, 0);
  assert.equal(enabled.focused, undefined);
  context.renderExpeditionHistory = originalRenderer;
});
const previousCurrentTab = vm.runInContext('AppState.currentTab', context);
vm.runInContext(`
  AppState.currentTab='travel';
  addExpedition({...testExpedition,id:'exp_delete_test',name:'Deletable trip'});
  renderExpeditionHistory();
`, context);
feed.querySelectorAll('[data-delete-expedition]')
  .find(button => button.dataset.deleteExpedition === 'exp_delete_test').handlers.click();
check('travel log deletion requires explicit confirmation and can be cancelled', () => {
  assert.match(feed.innerHTML, /Delete this travel log\? This cannot be undone\./);
  assert.match(feed.innerHTML, /data-confirm-delete-expedition="exp_delete_test"/);
  assert.match(feed.innerHTML, /data-cancel-delete-expedition="exp_delete_test"/);
  assert.equal(vm.runInContext(
    "confirmingTravelLogDeletion.has('exp_delete_test')", context), true);
});
feed.querySelectorAll('[data-cancel-delete-expedition]')
  .find(button => button.dataset.cancelDeleteExpedition === 'exp_delete_test').handlers.click();
check('cancelling a pending travel log deletion leaves the trip in place', () => {
  assert.ok(feed.innerHTML.includes('data-delete-expedition="exp_delete_test"'));
  assert.equal(vm.runInContext(
    "AppState.expeditions.some(exp=>exp.id==='exp_delete_test')", context), true);
});
feed.querySelectorAll('[data-delete-expedition]')
  .find(button => button.dataset.deleteExpedition === 'exp_delete_test').handlers.click();
const originalLocalStorageSetItem = context.localStorage.setItem;
context.localStorage.setItem = () => { throw new Error('Deletion storage full'); };
feed.querySelectorAll('[data-confirm-delete-expedition]')
  .find(button => button.dataset.confirmDeleteExpedition === 'exp_delete_test').handlers.click();
context.localStorage.setItem = originalLocalStorageSetItem;
check('failed deletion persistence rolls back the trip and resets its confirmation state', () => {
  assert.equal(vm.runInContext(
    "AppState.expeditions.some(exp=>exp.id==='exp_delete_test')", context), true);
  assert.ok(feed.innerHTML.includes('data-delete-expedition="exp_delete_test"'));
  assert.equal(vm.runInContext(
    "confirmingTravelLogDeletion.has('exp_delete_test')", context), false);
});
feed.querySelectorAll('[data-delete-expedition]')
  .find(button => button.dataset.deleteExpedition === 'exp_delete_test').handlers.click();
feed.querySelectorAll('[data-confirm-delete-expedition]')
  .find(button => button.dataset.confirmDeleteExpedition === 'exp_delete_test').handlers.click();
check('confirmed travel log deletion persists and removes the log from the history and ledger', () => {
  assert.equal(vm.runInContext(
    "AppState.expeditions.some(exp=>exp.id==='exp_delete_test')", context), false);
  assert.ok(!feed.innerHTML.includes('data-trip="exp_delete_test"'));
  assert.equal(vm.runInContext(
    "confirmingTravelLogDeletion.has('exp_delete_test')", context), false);
});
feed.querySelectorAll = originalFeedQuerySelectorAll;
vm.runInContext(`AppState.currentTab=${JSON.stringify(previousCurrentTab)}`, context);
const savedRarityExpeditions = vm.runInContext('JSON.stringify(AppState.expeditions)', context);
try {
  vm.runInContext(`AppState.expeditions=[{
    ...AppState.expeditions[0],
    routeCoords:[[37,-120],[38,-119]],
    routeStops:[
      {kind:'place',id:'rarity_stop',name:'Hidden Gem Stop',coords:[37,-120],rarityTier:'Hidden Gem'},
      {kind:'place',id:'rarity_stop_2',name:'Uncharted Stop',coords:[38,-119],rarityTier:'Uncharted'}
    ]
  }];renderExpeditionHistory()`, context);
  check('Travel Log itinerary renders rarity badges for expedition stops', () => {
    const itinerary = element('travelLogFeed').innerHTML;
    assert.ok(itinerary.includes('Hidden Gem Stop'));
    assert.ok(itinerary.includes('💎 Hidden Gem'));
    assert.ok(itinerary.includes('🌌 Uncharted'));
  });
} finally {
  context.savedRarityExpeditions = savedRarityExpeditions;
  vm.runInContext('AppState.expeditions=JSON.parse(savedRarityExpeditions);renderExpeditionHistory()', context);
}
const rarityEnrichmentHelpers = vm.runInContext('({cachedRarity:CoordinateLookups.cachedRarity, lookupRarityWithFallback:CoordinateLookups.lookupRarityWithFallback, updateExpedition, refreshTravelUI})', context);
const savedEnrichmentExpeditions = vm.runInContext('JSON.stringify(AppState.expeditions)', context);
try {
  vm.runInContext(`
    AppState.expeditions=[{
      ...AppState.expeditions[0],id:'exp_rarity_enrichment',
      routeCoords:[[10.1234,20.2345]],
      routeStops:[{kind:'place',id:'rarity_missing',name:'Lookup Place',coords:[10.1234,20.2345]}]
    }];
    CoordinateLookups.cachedRarity=()=>null;
    CoordinateLookups.lookupRarityWithFallback=async (lat,lng)=>CoordinateLookups.normalizeRarity({
      placeName:'Lookup Place',reviewCount:null,popularityScore:30,rarityTier:'Deep Cut',
      matchedLat:lat,matchedLng:lng,cached:false,source:'Test rarity provider',method:'provider-popularity'
    },lat,lng);
    updateExpedition=updated=>{
      const index=AppState.expeditions.findIndex(item=>item.id===updated.id);
      AppState.expeditions[index]=updated;
    };
    refreshTravelUI=()=>{};
  `, context);
  await vm.runInContext("enrichExpeditionStopRarities('exp_rarity_enrichment')", context);
  vm.runInContext('renderExpeditionHistory()', context);
  check('missing expedition-stop rarity resolves asynchronously and displays its badge', () => {
    assert.equal(vm.runInContext("AppState.expeditions[0].routeStops[0].rarityTier", context), 'Deep Cut');
    assert.ok(element('travelLogFeed').innerHTML.includes('ph-map-trifold'));
    assert.ok(element('travelLogFeed').innerHTML.includes('Deep Cut'));
  });
} finally {
  context.rarityEnrichmentHelpers = rarityEnrichmentHelpers;
  context.savedEnrichmentExpeditions = savedEnrichmentExpeditions;
  vm.runInContext(`
    CoordinateLookups.cachedRarity=rarityEnrichmentHelpers.cachedRarity;
    CoordinateLookups.lookupRarityWithFallback=rarityEnrichmentHelpers.lookupRarityWithFallback;
    updateExpedition=rarityEnrichmentHelpers.updateExpedition;
    refreshTravelUI=rarityEnrichmentHelpers.refreshTravelUI;
    AppState.expeditions=JSON.parse(savedEnrichmentExpeditions);
    renderExpeditionHistory();
  `, context);
}
check('the travel log is its own tab rendering a chronological feed with per-trip mini-maps', () => {
  assert.ok(html.includes('data-tab="travel"'));
  assert.ok(html.includes('id="tabContent-travel"'));
  assert.ok(html.includes('id="travelLogFeed"'));
  // Expedition history moved out of the passport tab entirely.
  assert.ok(!html.includes('id="expeditionHistory"'));
  assert.ok(!html.includes('expeditionHistoryTitle'));
  assert.ok(html.includes("document.getElementById('tabContent-travel').classList.add('hidden')"));
  const feed = element('travelLogFeed').innerHTML;
  assert.ok(feed.includes('SEPTEMBER 2026'));
  assert.ok(feed.includes('id="mini-map-exp_test"'));
  assert.ok(feed.includes('travel-journal-summary'));
  assert.match(feed, /<details class="travel-journal-card[^>]+data-trip="exp_test">/);
  const summary = feed.slice(feed.indexOf('<summary class="travel-journal-summary'), feed.indexOf('</summary>'));
  assert.ok(summary.includes('Total mileage'));
  assert.ok(summary.includes('Elevation range'));
  assert.ok(!summary.includes('Riverside'));
  assert.ok(!summary.includes('Edit trip'));
  // Leaflet is absent from this harness, so the feed renders without any map instances.
  assert.equal(vm.runInContext('Object.keys(travelLogMaps).length', context), 0);
});
check('mini-maps plot every route stop and frame multi-stop trips that have no polyline', () => {
  const previousL = context.L;
  const savedExpeditions = vm.runInContext('JSON.stringify(AppState.expeditions)', context);
  const drawn = { markers: [], polylines: [], fitBounds: [], setView: [], removed: 0 };
  context.L = {
    map: () => ({
      remove: () => { drawn.removed += 1; },
      fitBounds: (bounds, options) => drawn.fitBounds.push([bounds, options]),
      setView: (center, zoom) => drawn.setView.push([center, zoom])
    }),
    tileLayer: () => ({ addTo() { return this; } }),
    polyline: (coords, options) => { drawn.polylines.push({ coords, options }); return { addTo() { return this; } }; },
    circleMarker: coords => { drawn.markers.push(coords); return { addTo() { return this; } }; },
    latLngBounds: coords => coords
  };
  // Sandbox arrays cross realms, so compare plain JSON snapshots rather than prototypes.
  const plain = value => JSON.parse(JSON.stringify(value));
  try {
    vm.runInContext(`
      travelLogBase = AppState.expeditions[0];
      AppState.expeditions = [{ ...travelLogBase, id: 'exp_stops', routeCoords: [], routeStops: [
        { kind: 'place', id: 'a', name: 'A', coords: [37, -120] },
        { kind: 'place', id: 'b', name: 'B', coords: [38, -119] },
        { kind: 'place', id: 'c', name: 'C', coords: [null, null] }
      ] }];
      renderExpeditionHistory();
    `, context);
    assert.deepEqual(plain(drawn.markers), [[37, -120], [38, -119]]);
    assert.equal(drawn.polylines.length, 0);
    assert.deepEqual(plain(drawn.fitBounds[0][0]), [[37, -120], [38, -119]]);
    assert.equal(drawn.setView.length, 0);
    vm.runInContext(`
      AppState.expeditions = [{ ...travelLogBase, id: 'exp_single', routeCoords: [], routeStops: [
        { kind: 'place', id: 'a', name: 'A', coords: [37, -120] }
      ] }];
      renderExpeditionHistory();
    `, context);
    assert.equal(drawn.removed, 1);
    assert.deepEqual(plain(drawn.markers), [[37, -120], [38, -119], [37, -120]]);
    assert.deepEqual(plain(drawn.setView), [[[37, -120], 8]]);
    assert.equal(drawn.fitBounds.length, 1);
  } finally {
    context.L = previousL;
    vm.runInContext(`AppState.expeditions = ${savedExpeditions}; delete globalThis.travelLogBase; renderExpeditionHistory();`, context);
  }
  context.L = {
    ...context.L,
    map: () => ({
      remove: () => { drawn.removed += 1; },
      fitBounds: (bounds, options) => drawn.fitBounds.push([bounds, options]),
      setView: (center, zoom) => drawn.setView.push([center, zoom])
    }),
    tileLayer: () => ({ addTo() { return this; } }),
    polyline: (coords, options) => { drawn.polylines.push({ coords, options }); return { addTo() { return this; } }; },
    circleMarker: coords => { drawn.markers.push(coords); return { addTo() { return this; } }; },
    latLngBounds: coords => coords
  };
  const ferryStops = [
    { kind: 'place', id: 'bellingham', name: 'Bellingham', coords: [48.75, -122.48] },
    { kind: 'place', id: 'sitka', name: 'Sitka', coords: [57.05, -135.33] }
  ];
  context.testFerryExpedition = {
    ...JSON.parse(savedExpeditions)[0], id: 'exp_ferry', transitTags: ['ferry'],
    routeStops: ferryStops, routeCoords: ferryStops.map(stop => stop.coords),
    routeLegs: [{ mode: 'ferry', routeSource: 'routed',
      routeCoords: [[48.75, -122.48], [54, -130], [57.05, -135.33]], countyIds: [] }]
  };
  vm.runInContext(`
    AppState.expeditions = [testFerryExpedition];
    renderExpeditionHistory();
  `, context);
  check('Travel Log mini-map replaces saved highway ferry geometry with a dashed direct connector',()=>{
    const line=drawn.polylines.at(-1);
    assert.deepEqual(plain(line.coords),[[48.75,-122.48],[57.05,-135.33]]);
    assert.equal(line.options.color,'#38bdf8');
    assert.equal(line.options.dashArray,'8, 8');
    assert.equal(vm.runInContext(
      "travelLogBadges(testFerryExpedition).find(badge => badge.label === 'Water Transit').tone",
      context
    ),'bg-sky-950 text-sky-300 border-sky-500/40');
    assert.equal(vm.runInContext(
      "travelLogBadges({...testFerryExpedition, transitTags:['flight']}).find(badge => badge.label === 'Flight').tone",
      context
    ),'bg-slate-800 text-slate-300 border-slate-500/40');
    assert.deepEqual(plain(drawn.fitBounds.at(-1)[0]),[[48.75,-122.48],[57.05,-135.33],
      [48.75,-122.48],[57.05,-135.33]]);
  });
  vm.runInContext(`destroyTravelLogMaps();AppState.expeditions=${savedExpeditions};delete globalThis.testFerryExpedition`, context);
  context.L = null;
  vm.runInContext('renderExpeditionHistory()', context);
  context.L = previousL;
  assert.equal(vm.runInContext('Object.keys(travelLogMaps).length', context), 0);
});
check('logged expedition routes join legacy route corridors in the same canvas', () => {
  const savedExpeditions = vm.runInContext('JSON.stringify(AppState.expeditions)', context);
  context.fogOperations.length = 0;
  vm.runInContext("AppState.expeditions=AppState.expeditions.map(exp=>({...exp,transitTags:['road']}));drawFogOfWar()", context);
  assert.equal(context.fogOperations.filter(op => op[0] === 'stroke').length, 1);
  assert.equal(context.fogOperations.filter(op => op[0] === 'polygonFill' && op[1] === 'evenodd').length, 1);
  vm.runInContext(`AppState.expeditions=${savedExpeditions}`, context);
});
check('journal cards keep the itinerary collapsed, show one highlight, and preserve prose and photos during route edits', () => {
  const saved = vm.runInContext('JSON.stringify(AppState.expeditions)', context);
  try {
    vm.runInContext(`
      AppState.expeditions[0]={...AppState.expeditions[0],
        journal:'A <script>memory</script>\\nA second line.',
        photos:['data:image/jpeg;base64,YWJjZA==','data:image/jpeg;base64,ZWZnaA==']};
      renderExpeditionHistory();
    `, context);
    const feed = element('travelLogFeed').innerHTML;
    assert.equal((feed.match(/<img class="travel-journal-highlight"/g) || []).length, 1, 'only one highlight photo is built before opening');
    assert.ok(feed.includes('travel-journal-highlight'));
    assert.ok(!feed.includes('A &lt;script&gt;memory'));
    const collapsedJournal = feed.match(/<div class="travel-journal-photos">([\s\S]*?)<\/div>/)?.[1] || '';
    assert.ok(!collapsedJournal.includes('ZWZnaA=='), 'remaining journal images are not inserted until the journal opens');
    assert.ok(feed.indexOf('Itinerary &amp; trip details') > feed.indexOf('</summary>'));
    const result = vm.runInContext(`(()=>{
      const editing=expeditionEditingId, draft=expeditionDraft;
      try {
        expeditionEditingId=AppState.expeditions[0].id;expeditionDraft=[];
        return draftExpedition([]);
      } finally { expeditionEditingId=editing;expeditionDraft=draft; }
    })()`, context);
    assert.equal(result.journal, 'A <script>memory</script>\nA second line.');
    assert.equal(result.photos.length, 2);
  } finally {
    vm.runInContext(`AppState.expeditions=${saved};renderExpeditionHistory()`, context);
  }
});
check('collapse journal closes the trip, restores header focus, and retains unsaved journal text', () => {
  let focused = false, scrolled = false;
  const card = { open: true, dataset: { trip: 'collapse_test' },
    querySelector: () => ({ focus(options) { focused = options.preventScroll; } }),
    scrollIntoView(options) { scrolled = options.block === 'nearest'; } };
  context.collapseTestCard = card;
  try {
    vm.runInContext(`
      openTravelLogs.add('collapse_test');
      travelJournalDrafts.set('collapse_test',{journal:'Still writing'});
      collapseTravelJournal(collapseTestCard);
    `, context);
    assert.equal(card.open, false);
    assert.equal(focused, true);
    assert.equal(scrolled, true);
    assert.equal(vm.runInContext("openTravelLogs.has('collapse_test')", context), false);
    assert.equal(vm.runInContext("travelJournalDrafts.get('collapse_test').journal", context), 'Still writing');
    assert.ok(expeditionUi.includes('data-collapse-journal'));
    assert.ok(html.includes('.travel-journal-card[open] > summary .travel-journal-collapse-hint'));
  } finally {
    vm.runInContext("travelJournalDrafts.delete('collapse_test');openTravelLogs.delete('collapse_test')", context);
    delete context.collapseTestCard;
  }
});
check('profile flags use visited/lived countries only, sort alphabetically, deduplicate aliases and fall back for unknown countries', () => {
  const saved = vm.runInContext('JSON.stringify(passportPayload())', context);
  try {
    const result = vm.runInContext(`(()=>{
      applyPassport(migratePassport({regions:{
        'c:United States of America':'l','c:France':'v','c:Japan':'w','c:Canada':'t'
      }}));
      return profileCountryFlags(calculateStats().visitedCountries);
    })()`, context);
    assert.deepEqual(JSON.parse(JSON.stringify(result)).map(flag => [flag.name, flag.src]), [
      ['France', './assets/flags/fr.png'], ['United States', './assets/flags/us.png']
    ]);
    const aliases = vm.runInContext("profileCountryFlags(['United States','United States of America','Dem. Rep. Congo','Vatican','Atlantis'])", context);
    assert.equal(aliases.length, 4);
    assert.equal(aliases.find(flag => flag.code === 'CD').src, './assets/flags/cd.png');
    assert.equal(aliases.find(flag => flag.code === 'VA').src, './assets/flags/va.png');
    assert.equal(aliases.find(flag => flag.name === 'Atlantis').src, './assets/flags/unknown.png');
    assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('profileCountryFlags([])', context))), []);
    vm.runInContext("renderProfileFlags(['France','United States of America'])", context);
    assert.ok(element('passportFlags').innerHTML.includes('France flag'));
    assert.ok(element('passportFlags').innerHTML.indexOf('France') < element('passportFlags').innerHTML.indexOf('United States'));
    assert.ok(html.includes('image-rendering: pixelated'));
    assert.ok(html.includes('DaFluffyPotato'));
  } finally {
    vm.runInContext(`applyPassport(${saved})`, context);
  }
});
check('profile state flags map visited and lived US states to supplied artwork, including the home state', () => {
  const saved = vm.runInContext('JSON.stringify(passportPayload())', context);
  try {
    const result = vm.runInContext(`(()=>{
      applyPassport(migratePassport({regions:{
        's:California':'l','s:Alabama':'v','s:Wyoming':'w'
      }}));
      const stats=calculateStats();
      return {states:stats.visitedStates,flags:profileStateFlags(stats.visitedStates)};
    })()`, context);
    const plain = JSON.parse(JSON.stringify(result));
    assert.deepEqual(plain.states, ['California', 'Alabama']);
    assert.deepEqual(plain.flags.map(flag => [flag.name, flag.src]), [
      ['Alabama', './assets/pixel_usa_state_flags_av_reference/alabama.png'],
      ['California', './assets/pixel_usa_state_flags_av_reference/california.png']
    ]);
    assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext(
      "profileStateFlags(['New Hampshire','District of Columbia','New Hampshire'])", context
    ))).map(flag => [flag.name, flag.src]), [
      ['New Hampshire', './assets/pixel_usa_state_flags_av_reference/newhampshire.png']
    ]);
    vm.runInContext("renderProfileStateFlags(['California'])", context);
    assert.ok(element('passportStateFlags').innerHTML.includes('California flag'));
    assert.ok(html.includes('id="passportStateFlags"'));
  } finally {
    vm.runInContext(`applyPassport(${saved})`, context);
  }
});
check('profile flag images retry the unknown asset once when a country has no flag file', () => {
  const list = element('passportFlags');
  const original = list.querySelectorAll;
  let fail, options;
  const image = { src: './assets/flags/um.png', addEventListener(event, handler, settings) {
    assert.equal(event, 'error'); fail = handler; options = settings;
  } };
  list.querySelectorAll = selector => selector === 'img' ? [image] : [];
  try {
    vm.runInContext("renderProfileFlags(['United States Minor Outlying Islands'])", context);
    assert.equal(options.once, true);
    fail();
    assert.equal(image.src, './assets/flags/unknown.png');
  } finally {
    list.querySelectorAll = original;
  }
});
check('flag names reveal on interaction without toggling their surrounding trip card', () => {
  const list = element('passportFlags'), original = list.querySelectorAll;
  const handlers = {};
  let focused = 0, prevented = 0, stopped = 0;
  const flag = { addEventListener(name, handler) { handlers[name] = handler; }, focus() { focused++; } };
  list.querySelectorAll = selector => selector === '.country-flag' ? [flag] : [];
  try {
    vm.runInContext("renderProfileFlags(['France'])", context);
    assert.ok(list.innerHTML.includes('role="button" tabindex="0" aria-label="France flag"'));
    assert.ok(list.innerHTML.includes('class="country-flag-name" aria-hidden="true">France'));
    const event = { preventDefault() { prevented++; }, stopPropagation() { stopped++; } };
    handlers.click(event);
    handlers.keydown({ ...event, key: 'Enter' });
    handlers.keydown({ ...event, key: ' ' });
    handlers.keydown({ ...event, key: 'Tab' });
    assert.equal(focused, 3);
    assert.equal(prevented, 3);
    assert.equal(stopped, 3);
    assert.ok(html.includes('.country-flag:hover .country-flag-name'));
    assert.ok(html.includes('.country-flag:focus .country-flag-name'));
    assert.ok(html.includes('.country-flag-name { display: none;'));
  } finally { list.querySelectorAll = original; }
});
check('trip country flags exclude home-country aliases while state flags include home-state stops', () => {
  const result = vm.runInContext(`(()=>{
    const political=cachedPoliticalAt,home=AppState.homeBase,parks=PARKS,pois=AppState.customPois;
    const oldStates=usaRegionGeoJson,oldSubdivisions=worldSubdivisionGeoJson;
    const oldCountyFeatures={...countyFeaturesById};
    try {
      usaRegionGeoJson=[
        {id:'06',properties:{name:'California'}},
        {id:'32',properties:{name:'Nevada'}}
      ];
      worldSubdivisionGeoJson=[{properties:{isoA3:'CAN',country:'Canada'}}];
      countyFeaturesById['06073']={properties:{name:'San Diego County'}};
      countyFeaturesById['32003']={properties:{name:'Clark County'}};
      countyFeaturesById['CAN:Ontario']={properties:{name:'Ontario',country:'CAN'}};
      cachedPoliticalAt=(lat,lng)=>({
        countries:lat===0?['United States']:lat===1?['France']:['Canada'],
        states:lat===0?['California']:lat===1?['New Hampshire']:[]
      });
      AppState.homeBase={lat:0,lng:0};
      PARKS=[{id:'flagpark',intl:true,countryCode:'JP',country:'Japan',states:['Alabama']}];
      AppState.customPois=[{id:'flagpoi',political:{countries:['France'],states:['California']}}];
      const trip={routeStops:[{coords:[0,0]},{coords:[1,1]}],routeCoords:[[0,0],[1,1]],
        routeLegs:[{mode:'road',routeSource:'uploaded',routeCoords:[[0,0],[2,2],[1,1]],
          countyIds:['06073','32003','CAN:Ontario']}],
        parkIds:['flagpark'],customPoiIds:['flagpoi'],countyIds:[]};
      const foreign=travelLogCountryFlags(trip);
      const states=travelLogStateFlags(trip);
      AppState.homeBase=null;
      const noHome=travelLogCountryFlags(trip);
      AppState.homeBase={lat:0,lng:0};
      const domestic=travelLogCountryFlags({...trip,routeStops:[{coords:[0,0]}],parkIds:[],customPoiIds:[]});
      return {foreign,noHome,domestic,states};
    } finally {
      cachedPoliticalAt=political;AppState.homeBase=home;PARKS=parks;AppState.customPois=pois;
      usaRegionGeoJson=oldStates;worldSubdivisionGeoJson=oldSubdivisions;
      Object.keys(countyFeaturesById).forEach(id=>delete countyFeaturesById[id]);
      Object.assign(countyFeaturesById,oldCountyFeatures);
    }
  })()`, context);
  const plain = JSON.parse(JSON.stringify(result));
  assert.deepEqual(plain.foreign.map(flag => flag.code), ['CA', 'FR', 'JP']);
  assert.deepEqual(plain.noHome.map(flag => flag.code), ['CA', 'FR', 'JP', 'US']);
  assert.deepEqual(plain.domestic.map(flag => flag.code), ['CA']);
  assert.deepEqual(plain.states.map(flag => flag.name), ['Alabama', 'California', 'Nevada', 'New Hampshire']);
  assert.ok(expeditionUi.includes('data-trip-flags'));
  assert.ok(expeditionUi.includes('data-trip-state-flags'));
});
check('uploaded non-road tracks resolve traversed region IDs once and reuse them for flag rendering', () => {
  const result = vm.runInContext(`(()=>{
    const previousIndexes=coordinateIndexes,previousLookup=CoordinateLookups.routeCountyIds;
    let calls=0;
    const trip={countyIds:[],routeLegs:[{
      mode:'rail',routeSource:'uploaded',routeCoords:[[0,0],[1,1]],countyIds:[]
    }]};
    try {
      coordinateIndexes={counties:[{}]};
      CoordinateLookups.routeCountyIds=()=>{calls++;return ['CAN:Ontario'];};
      const first=travelLogCountyIds(trip),second=travelLogCountyIds(trip);
      return {calls,first,second};
    } finally {
      coordinateIndexes=previousIndexes;
      CoordinateLookups.routeCountyIds=previousLookup;
    }
  })()`, context);
  const plain = JSON.parse(JSON.stringify(result));
  assert.equal(plain.calls, 1);
  assert.deepEqual(plain.first, ['CAN:Ontario']);
  assert.deepEqual(plain.second, ['CAN:Ontario']);
});
check('journal headings and bullet lists render safely without interpreting HTML or inline scripts', () => {
  context.journalFormattingFixture = '# Day one\n## Highlights\n- Sunrise\n* Waterfall\n### Next time\n<script>alert(1)</script>\n[link](javascript:bad)';
  const rendered = vm.runInContext('journalMarkup(journalFormattingFixture)', context);
  assert.ok(rendered.includes('<h3>Day one</h3>'));
  assert.ok(rendered.includes('<h4>Highlights</h4>'));
  assert.ok(rendered.includes('<ul><li>Sunrise</li><li>Waterfall</li></ul>'));
  assert.ok(rendered.includes('<h5>Next time</h5>'));
  assert.ok(rendered.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!rendered.includes('<script>'));
  assert.ok(!rendered.includes('<a '));
  delete context.journalFormattingFixture;
});
check('journal formatting buttons operate on complete selected lines and toggle formatting', () => {
  const plain = expression => JSON.parse(JSON.stringify(vm.runInContext(expression, context)));
  assert.deepEqual(plain("journalFormatLines('Sunrise\\nWaterfall',0,17,'bullets')"),
    { value: '- Sunrise\n- Waterfall', start: 0, end: 21 });
  assert.deepEqual(plain("journalFormatLines('- Sunrise\\n- Waterfall',0,21,'bullets')"),
    { value: 'Sunrise\nWaterfall', start: 0, end: 17 });
  assert.deepEqual(plain("journalFormatLines('Intro\\nDay one\\nEnd',8,8,'heading')"),
    { value: 'Intro\n# Day one\nEnd', start: 6, end: 15 });
  assert.equal(plain("journalFormatLines('- Day one',2,2,'heading')").value, '# Day one');
  assert.equal(plain("journalFormatLines('',0,0,'bullets')").value, '- ');
  assert.equal(plain("journalFormatLines('One\\nTwo',0,4,'heading')").value, '# One\nTwo');
  assert.equal(plain("journalFormatLines('\\nTwo',0,0,'heading')").value, '# \nTwo');
});
check('trip mileage follows actual leg geometry and uses endpoints for flights with no track', () => {
  const result = vm.runInContext(`travelLogMetrics({
    routeCoords:[[0,0],[0,1],[1,1]],transitTags:['road','flight'],
    routeStops:[{coords:[0,0],elevationFt:100},{coords:[0,1],elevationFt:400},{coords:[1,1],elevationFt:200}],
    routeLegs:[{mode:'road',routeSource:'routed',routeCoords:[[0,0],[0,0.5],[0,1]]},
      {mode:'flight',routeSource:'none',routeCoords:[]}],
    minElevationFt:100,maxElevationFt:400
  })`, context);
  assert.equal(result.mileage, '≈ 138 mi');
  assert.equal(result.elevation, '100 to 400 ft');
  assert.equal(result.changes, '+300 / −200 ft between logged stops');
  const empty = vm.runInContext("travelLogMetrics({routeCoords:[],transitTags:[]})", context);
  assert.equal(empty.mileage, 'Not recorded');
  assert.equal(empty.elevation, 'Not recorded');
  assert.equal(empty.changes, '');
});
check('journal text and photos are excluded from the per-frame travel stats cache key', () => {
  const result = vm.runInContext(`(()=>{
    const trip=AppState.expeditions[0],before=travelStateKey();
    try {
      AppState.expeditions[0]={...trip,journal:'A long story',photos:['data:image/jpeg;base64,YWJjZA==']};
      const after=travelStateKey();
      AppState.expeditions[0]={...AppState.expeditions[0],name:'A different trip'};
      return {unchanged:before===after,travelChanged:after!==travelStateKey()};
    } finally { AppState.expeditions[0]=trip; }
  })()`, context);
  assert.equal(result.unchanged, true);
  assert.equal(result.travelChanged, true);
});
check('large route keys stay compact and invalidate on geometry replacement and appended points', () => {
  const result = vm.runInContext(`(()=>{
    const saved = AppState.expeditions;
    const route = Array.from({length:20000}, (_, i) => [40 + i / 100000, -110 + i / 100000]);
    try {
      AppState.expeditions = Array.from({length:20}, (_, i) => ({
        id:'perf-' + i, routeCoords:route, routeLegs:[{mode:'road', routeCoords:route}]
      }));
      const before = travelStateKey();
      AppState.expeditions[0].routeCoords = route.slice();
      const after = travelStateKey();
      route.push([41,-109]);
      return {length:before.length, replacement:before !== after, append:after !== travelStateKey()};
    } finally { AppState.expeditions = saved; }
  })()`, context);
  assert.ok(result.length < 10000, 'cache checks must not serialize hundreds of thousands of coordinates');
  assert.equal(result.replacement, true);
  assert.equal(result.append, true);
});
check('photo counts invalidate statistics without serializing photo payloads', () => {
  const result = vm.runInContext(`(()=>{
    const saved = {computeStats, statsCache, trips:AppState.expeditions};
    let calls = 0;
    try {
      computeStats = () => ({calls:++calls});
      statsCache = null;
      AppState.expeditions = [{id:'photo-test', photos:[]}];
      const before = calculateStats();
      const cached = calculateStats();
      AppState.expeditions[0].photos = ['data:image/jpeg;base64,YWJjZA=='];
      const after = calculateStats();
      return {reused:before === cached, updated:before !== after, calls};
    } finally {
      computeStats = saved.computeStats; statsCache = saved.statsCache;
      AppState.expeditions = saved.trips;
    }
  })()`, context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {reused:true, updated:true, calls:2});
});
check('journal saves are transactional, retain unsaved text on quota failure, and survive Passport reloads', () => {
  const snapshot = vm.runInContext('JSON.stringify(passportPayload())', context);
  const viewOnly = vm.runInContext('AppState.viewOnly', context);
  const query = context.document.querySelector;
  const write = context.localStorage.setItem;
  const form = element('journalTestForm');
  const textarea = element('journalTestText');
  const files = element('journalTestFiles');
  const gallery = element('journalTestGallery');
  const status = element('journalTestStatus');
  const save = element('journalTestSave');
  const preview = element('journalTestPreview');
  const heading = element('journalTestHeading');
  heading.dataset.journalFormat = 'heading';
  const originalQueryAll = form.querySelectorAll;
  const originalSelection = textarea.setSelectionRange;
  form.querySelectorAll = () => [heading];
  textarea.setSelectionRange = (start, end) => { textarea.selectionStart = start; textarea.selectionEnd = end; };
  form.elements = { journal: textarea, photos: files };
  form.querySelector = selector => selector === '[role="status"]' ? status :
    selector === '.travel-journal-photos' ? gallery : selector === '[data-journal-preview]' ? preview : save;
  const body = { dataset: {}, innerHTML: '', querySelector: selector => selector === 'form' ? form : gallery };
  context.document.querySelector = () => body;
  try {
    vm.runInContext(`AppState.viewOnly=false;renderTravelJournal(AppState.expeditions[0])`, context);
    assert.ok(body.innerHTML.includes('The story of your trip'));
    textarea.value = 'Day one';
    textarea.selectionStart = textarea.selectionEnd = 3;
    heading.handlers.click();
    assert.equal(textarea.value, '# Day one');
    assert.equal(preview.innerHTML, '<h3>Day one</h3>');
    assert.equal(status.textContent, 'Unsaved changes');
    heading.handlers.click();
    assert.equal(textarea.value, 'Day one');
    textarea.value = 'The view was worth the detour.\n<script>Just a memory</script>';
    textarea.handlers.input();
    vm.runInContext(`travelJournalDraft(AppState.expeditions[0]).photos.push(
      'data:image/jpeg;base64,YWJjZA==','data:image/jpeg;base64,ZWZnaA==')`, context);
    gallery.handlers.click({ target: { closest: () => ({ dataset: { removePhoto: '0' } }) } });
    assert.ok(gallery.innerHTML.includes('ZWZnaA=='));
    assert.ok(!gallery.innerHTML.includes('YWJjZA=='));
    context.localStorage.setItem = () => { throw new Error('Journal test storage full'); };
    form.handlers.submit({ preventDefault() {} });
    assert.match(status.textContent, /Not saved:/);
    assert.equal(textarea.value, 'The view was worth the detour.\n<script>Just a memory</script>');
    assert.equal(vm.runInContext("AppState.expeditions[0].journal || ''", context), '');
    context.localStorage.setItem = write;
    form.handlers.submit({ preventDefault() {} });
    const passport = JSON.parse(savedJson);
    assert.equal(passport.expeditions[0].journal, textarea.value);
    assert.deepEqual(passport.expeditions[0].photos, ['data:image/jpeg;base64,ZWZnaA==']);
    vm.runInContext('loadPersistedState()', context);
    assert.equal(vm.runInContext('AppState.expeditions[0].journal', context), textarea.value);
    body.dataset = {};
    vm.runInContext('AppState.viewOnly=true;renderTravelJournal(AppState.expeditions[0])', context);
    assert.ok(body.innerHTML.includes('&lt;script&gt;Just a memory&lt;/script&gt;'));
    assert.ok(!body.innerHTML.includes('<form'));
    assert.ok(!body.innerHTML.includes('type="file"'));
    assert.ok(!body.innerHTML.includes('data-remove-photo'));
  } finally {
    context.document.querySelector = query;
    context.localStorage.setItem = write;
    form.querySelectorAll = originalQueryAll;
    textarea.setSelectionRange = originalSelection;
    vm.runInContext(`applyPassport(${snapshot});AppState.viewOnly=${viewOnly};travelJournalDrafts.clear();renderExpeditionHistory()`, context);
  }
});
{
  const originalImage = context.Image, originalURL = context.URL, create = context.document.createElement;
  let revoked = 0;
  const encodings = [];
  const encodedSizes = [];
  const photo = 'data:image/jpeg;base64,YWJjZA==';
  const canvas = { getContext: () => ({ fillRect() {}, drawImage() {} }),
    toDataURL(type, quality) {
      encodings.push([type, quality]);
      encodedSizes.push([this.width, this.height]);
      return quality > 0.65 ? 'x'.repeat(travelLedger.journalLimits.photoCharacters + 1) : photo;
    } };
  context.Image = class {
    naturalWidth = 4000; naturalHeight = 3000;
    set src(value) { this.onload(); }
  };
  context.URL = { createObjectURL: () => 'blob:test-photo', revokeObjectURL() { revoked++; } };
  context.document.createElement = tag => tag === 'canvas' ? canvas : create(tag);
  try {
    const result = await vm.runInContext("compressJournalPhoto({type:'image/png',size:2000000})", context);
    check('photos are resized and recompressed locally with a bounded output and released object URLs', () => {
      assert.equal(result, photo);
      assert.deepEqual(encodedSizes[0], [960, 720]);
      assert.equal(canvas.width, 0, 'the compression canvas backing store is released');
      assert.equal(canvas.height, 0);
      assert.deepEqual(encodings, [['image/jpeg', 0.8], ['image/jpeg', 0.65]]);
      assert.equal(revoked, 1);
    });
    await assert.rejects(vm.runInContext("compressJournalPhoto({type:'image/svg+xml',size:100})", context), /JPEG, PNG, or WebP/);
    await assert.rejects(vm.runInContext("compressJournalPhoto({type:'image/jpeg',size:16000000})", context), /15 MB/);
    canvas.toDataURL = () => 'x'.repeat(travelLedger.journalLimits.photoCharacters + 1);
    await assert.rejects(vm.runInContext("compressJournalPhoto({type:'image/jpeg',size:100})", context), /still too large/);
    assert.equal(revoked, 2, 'failed encodes also release their object URLs');
  } finally {
    context.Image = originalImage;
    context.URL = originalURL;
    context.document.createElement = create;
  }
}
check('hidden mini-maps wait for layout and refit route bounds without animation on resize', () => {
  const previousL = context.L, previousObserver = context.ResizeObserver;
  const snapshot = vm.runInContext('JSON.stringify(AppState.expeditions)', context);
  let width = 0, observed, callback, created = 0, invalidated = 0, disconnected = 0;
  const fits = [];
  const host = element('mini-map-exp_layout');
  host.id = 'mini-map-exp_layout';
  host.getBoundingClientRect = () => ({ width, height: 164 });
  context.ResizeObserver = class {
    constructor(handler) { callback = handler; }
    observe(target) { observed = target; }
    disconnect() { disconnected++; }
  };
  context.L = {
    map() { created++; return { remove() {}, invalidateSize() { invalidated++; },
      fitBounds(bounds, options) { fits.push([bounds, options]); } }; },
    tileLayer: () => ({ addTo() {} }), latLngBounds: coords => coords,
    polyline: () => ({ addTo() {} }), circleMarker: () => ({ addTo() {} })
  };
  try {
    vm.runInContext(`AppState.expeditions=[{...AppState.expeditions[0],id:'exp_layout'}];renderExpeditionHistory()`, context);
    assert.equal(created, 0, 'no map is fitted inside a zero-size hidden tab');
    assert.equal(observed, host);
    width = 210;
    callback([{ target: host, contentRect: { width, height: 164 } }]);
    assert.equal(created, 1);
    assert.equal(fits.length, 1);
    assert.equal(fits[0][1].animate, false);
    assert.equal(fits[0][1].maxZoom, 10);
    callback([{ target: host, contentRect: { width: 350, height: 164 } }]);
    assert.equal(invalidated, 1);
    assert.equal(fits.length, 2);
    assert.equal(created, 1, 'resizing reuses the map instead of leaking another instance');
    vm.runInContext('destroyTravelLogMaps()', context);
    assert.equal(disconnected, 1);
  } finally {
    context.L = previousL;
    context.ResizeObserver = previousObserver;
    delete host.getBoundingClientRect;
    vm.runInContext(`AppState.expeditions=${snapshot};renderExpeditionHistory()`, context);
  }
});
check('travel mini-maps are created near the viewport, released offscreen and disconnected on teardown', () => {
  const previousL = context.L, previousObserver = context.IntersectionObserver;
  let callback, observed = [], created = 0, removed = 0, disconnected = 0;
  context.IntersectionObserver = class {
    constructor(handler, options) {callback=handler; assert.equal(options.rootMargin,'200px');}
    observe(target) {observed.push(target);}
    disconnect() {disconnected++;}
  };
  context.L = {
    map() {created++; return {remove(){removed++;}, invalidateSize(){}, fitBounds(){}, setView(){}};},
    tileLayer:()=>({addTo(){}}), latLngBounds:coords=>coords,
    polyline:()=>({addTo(){}}), circleMarker:()=>({addTo(){}})
  };
  try {
    vm.runInContext(`
      globalThis.lazyMapSaved={trips:AppState.expeditions,tab:AppState.currentTab,open:globalRoutesOpen};
      AppState.currentTab='travel';globalRoutesOpen=false;
      AppState.expeditions=Array.from({length:20},(_,i)=>({...AppState.expeditions[0],id:'lazy-'+i}));
      renderExpeditionHistory();
    `,context);
    assert.equal(created,0);
    assert.equal(observed.length,20);
    observed.forEach((host,index)=>{host.id=`mini-map-lazy-${index}`;});
    callback([{target:observed[0],isIntersecting:true},{target:observed[1],isIntersecting:true}]);
    assert.equal(created,2);
    callback([{target:observed[0],isIntersecting:false}]);
    assert.equal(removed,1);
    assert.equal(vm.runInContext('Object.keys(travelLogMaps).length',context),1);
    callback([{target:observed[0],isIntersecting:true}]);
    assert.equal(created,3);
    vm.runInContext('destroyTravelLogMaps()',context);
    assert.equal(disconnected,1);
    assert.equal(removed,3);
  } finally {
    context.L=previousL;
    if (previousObserver === undefined) delete context.IntersectionObserver;
    else context.IntersectionObserver=previousObserver;
    vm.runInContext(`
      AppState.expeditions=lazyMapSaved.trips;AppState.currentTab=lazyMapSaved.tab;
      globalRoutesOpen=lazyMapSaved.open;delete globalThis.lazyMapSaved;
    `,context);
  }
});
check('saved and imported road/AWD legs reveal entire crossed counties, including land far from the route', () => {
  vm.runInContext(`
    globalThis.roadCountySaved={state:{...AppState},map,PARKS,coordinateIndexes,
      county:countyFeaturesById['08059']};
    applyPassport(migratePassport({}));
    AppState.currentTab='map';AppState.mode='rpg';
    PARKS=[];coordinateIndexes=null;
    map={getZoom:()=>4,options:{crs:{scale:zoom=>256*2**zoom}},
      latLngToContainerPoint:([lat,lng])=>({x:lng*100,y:lat*100})};
    countyFeaturesById['08059']={geometry:{type:'Polygon',
      coordinates:[[[0,0],[5,0],[5,5],[0,5],[0,0]]]}};
  `, context);
  try {
    for (const mode of ['road', 'awd']) {
      for (const routeSource of ['routed', 'uploaded']) {
        context.roadCountyMode=mode;
        context.roadCountySource=routeSource;
        vm.runInContext(`
          AppState.expeditions=[{...testExpedition,parkIds:[],customPoiIds:[],countyIds:[],
            transitTags:[roadCountyMode],routeCoords:[[0,0],[0,1]],
            routeLegs:[{mode:roadCountyMode,routeSource:roadCountySource,
              routeCoords:[[0,0],[0,1]],countyIds:['08059']}]}];
          fogOperations.length=0;
          drawFogOfWar();
        `, context);
        assert.equal(context.fogOperations.filter(op=>op[0]==='polygonFill').length,1);
        assert.ok(context.fogOperations.some(op=>op[0]==='lineTo' && op[1]===500 && op[2]===500),
          `${mode}/${routeSource}: the distant county corner must be included, not just the road corridor`);
        assert.equal(vm.runInContext('loggedCountyStatuses(false)["08059"]',context),'v');
      }
    }
    vm.runInContext('AppState.expeditions=[];fogOperations.length=0;drawFogOfWar()',context);
    assert.equal(context.fogOperations.filter(op=>op[0]==='polygonFill').length,0,
      'removing the only trip must restore fog over its counties');
  } finally {
    vm.runInContext(`
      Object.assign(AppState,roadCountySaved.state);
      ({map,PARKS,coordinateIndexes}=roadCountySaved);
      if(roadCountySaved.county) countyFeaturesById['08059']=roadCountySaved.county;
      else delete countyFeaturesById['08059'];
      delete globalThis.roadCountySaved;
    `,context);
    delete context.roadCountyMode;
    delete context.roadCountySource;
  }
});
check('all ledger fields survive local and shared payload migration', () => {
  vm.runInContext('saveState();applyPassport(migratePassport(JSON.parse(localStorage.getItem("cartovella_state"))))', context);
  const saved = JSON.parse(savedJson);
  assert.equal(saved.storageFormat, 'encoded-route-polyline-v1');
  assert.equal(saved.expeditions.length, 1);
  assert.equal(saved.counties['06073'], 'l');
  assert.ok(Array.isArray(saved.customPois));
  assert.equal(saved.customLocations, undefined);
  assert.equal(saved.clearedCounties, undefined);
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(passportPayload())', context)),
    JSON.parse(vm.runInContext(`JSON.stringify(expandStoredPassport(${JSON.stringify(saved)}))`, context)));
});
check('failed expedition persistence rolls back every promoted region, county, pin and ledger', () => {
  const before = vm.runInContext('JSON.stringify(passportPayload())', context);
  context.localStorage.setItem = () => { throw new Error('Storage full'); };
  assert.throws(() => vm.runInContext(`addExpedition({...testExpedition,id:'exp_second',countyIds:['06065']})`, context), /Storage full/);
  assert.equal(vm.runInContext('JSON.stringify(passportPayload())', context), before);
  context.localStorage.setItem = (key, value) => { if (key === 'cartovella_state') savedJson = value; };
});
context.CoordinateLookups = {
  ...coordinateLookups,
  politicalRegion: () => null,
  biomeRegion: () => ({ biomes: ['5'] }),
  lookupElevation: async () => ({ feet: 12000 })
};
vm.runInContext(`
  coordinateIndexes={ecoregions:[],mangroves:[]};
  expeditionDraft=[
    {kind:'county',id:'06065',name:'Riverside',coords:[33.5,-117.2]},
    {kind:'county',id:'06059',name:'Orange',coords:[33.6,-117.8]},
    {kind:'county',id:'06065',name:'Riverside',coords:[33.5,-117.2]}
  ];
  expeditionPreparedLegs=expeditionDraft.slice(1).map((stop,index)=>({
    mode:'road',routeCoords:[expeditionDraft[index].coords,stop.coords],countyIds:[]
  }));
  expeditionPreparedKey=expeditionRouteKey();
`, context);
element('expeditionName').value = 'Wizard day trip';
element('expeditionStart').value = '2026-09-10';
element('expeditionEnd').value = '2026-09-10';
await element('expeditionForm').handlers.submit({ preventDefault() {} });
check('wizard samples elevation and commits one expedition with ordered coordinates', () => {
  assert.equal(vm.runInContext('AppState.expeditions.length', context), 2, element('expeditionStatus').textContent);
  assert.equal(vm.runInContext('AppState.expeditions[1].minElevationFt', context), 12000);
  assert.equal(vm.runInContext('AppState.counties["06065"]', context), 'v');
  assert.equal(vm.runInContext('AppState.expeditions[1].routeCoords.length', context), 3);
  assert.equal(vm.runInContext('AppState.expeditions[1].countyIds.length', context), 2);
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(AppState.expeditions[1].routeCoords)', context)),
    [[33.5, -117.2], [33.6, -117.8], [33.5, -117.2]]);
});
context.crypto.randomUUID = () => 'failed-wizard';
context.CoordinateLookups.lookupElevation = async () => { throw new Error('Elevation HTTP 503'); };
vm.runInContext("expeditionDraft=[{kind:'county',id:'06001',name:'Alameda',coords:[37,-122]}]", context);
await element('expeditionForm').handlers.submit({ preventDefault() {} });
check('failed elevation lookup retains draft with no visits, route or expedition persisted', () => {
  assert.equal(vm.runInContext('AppState.expeditions.length', context), 2);
  assert.equal(vm.runInContext('expeditionDraft.length', context), 1);
  assert.equal(vm.runInContext('AppState.counties["06001"]', context), undefined);
  assert.ok(element('expeditionStatus').textContent.includes('Not saved: Elevation HTTP 503'));
});
vm.runInContext('AppState.viewOnly=true', context);
check('read-only passports cannot add expeditions or POIs', () => {
  assert.throws(() => vm.runInContext('addExpedition({...testExpedition,id:"readonly"})', context), /read-only/);
  assert.throws(() => vm.runInContext('addCustomPoi(customLocation)', context), /read-only/);
});
check('park milestones form one class whose summary shows the highest achieved tier', () => {
  vm.runInContext(`
    AppState.viewOnly=false; applyPassport(migratePassport({}));
    coordinateIndexes=null; npsCatalogLoaded=true;
    PARKS=Array.from({length:31},(_,i)=>({id:'tier'+i,name:'Park '+i,lat:37,lng:-120,biomes:[],states:[]}));
  `, context);
  for (const [count, title] of [
    [0, 'First Steps'], [1, 'First Steps'], [4, 'First Steps'],
    [5, 'Trailblazer'], [15, 'Master Ranger'], [30, 'Grand Voyager']
  ]) {
    vm.runInContext(`AppState.pins=Object.fromEntries(PARKS.slice(0,${count}).map(p=>[p.id,'v']));
      statsCache=null;renderPassportView()`, context);
    const cards = element('achievementsContainer').innerHTML;
    const parkClass = cards.match(/<details[^>]*data-achievement-class="parkVisits"[\s\S]*?<\/details>/)?.[0] || '';
    const summary = parkClass.match(/<summary[\s\S]*?<\/summary>/)?.[0] || '';
    assert.ok(parkClass, `${count}: park class is present`);
    assert.equal((cards.match(/data-achievement-class="parkVisits"/g) || []).length, 1, `${count}: one park class`);
    assert.ok(summary.includes(`<h5 class="text-sm font-bold text-slate-100">${title}</h5>`),
      `${count}: ${title} is current; summary=${summary}`);
    const tierTitles = [...parkClass.matchAll(/data-achievement-tier="([^"]+)"/g)].map(([, title]) => title);
    const completedTitle = new Map([
      [1, 'First Steps'], [4, 'First Steps'], [5, 'Trailblazer'],
      [15, 'Master Ranger'], [30, 'Grand Voyager']
    ]).get(count);
    const expectedTierTitles = [
      'Completionist Legend', 'America the Beautiful', 'Grand Voyager',
      'Master Ranger', 'Trailblazer', 'First Steps'
    ].filter(title => title !== completedTitle);
    if (completedTitle !== 'Completionist Legend') {
      expectedTierTitles.splice(expectedTierTitles.indexOf('Completionist Legend'), 1);
      expectedTierTitles.push('Completionist Legend');
    }
    assert.deepEqual(tierTitles, expectedTierTitles, `${count}: tiers are ranked highest to lowest, omit the summary tier, and put an unearned capstone last`);
    for (const pathTitle of ['Grand Voyager', 'America the Beautiful', 'Completionist Legend']) {
      assert.ok(parkClass.includes(pathTitle), `${count}: ${pathTitle} is in the park progression`);
    }
    assert.ok(!parkClass.match(/<details[^>]*\sopen(?:\s|>)/), `${count}: class starts collapsed`);
    assert.ok(!cards.includes('Park Ranger'));
    assert.ok(cards.includes('data-achievement-section="unmet"'));
  }
  const npsAchievement = vm.runInContext("ACHIEVEMENTS.find(achievement => achievement.id === 'nps')", context);
  const originalNpsProgress = npsAchievement.progress;
  try {
    npsAchievement.progress = () => 10000;
    vm.runInContext('renderPassportView()', context);
    const parkClass = element('achievementsContainer').innerHTML.match(
      /<details[^>]*data-achievement-class="parkVisits"[\s\S]*?<\/details>/
    )?.[0] || '';
    const tierTitles = [...parkClass.matchAll(/data-achievement-tier="([^"]+)"/g)].map(([, title]) => title);
    assert.ok(parkClass.includes('<h5 class="text-sm font-bold text-slate-100">Completionist Legend</h5>'));
    assert.ok(!tierTitles.includes('Completionist Legend'), 'earned capstone is not repeated in the expanded list');
  } finally {
    npsAchievement.progress = originalNpsProgress;
  }
  vm.runInContext('npsCatalogLoaded=false;renderPassportView()', context);
  assert.ok(!element('achievementsContainer').innerHTML.includes('Completionist Legend'));
  assert.deepEqual(Array.from(vm.runInContext(
    "ACHIEVEMENT_CLASS_GROUPS.find(group=>group.id==='parkVisits').achievementIds", context
  )), ['firstSteps', 'trailblazer', 'masterRanger', 'grandVoyager', 'americaTheBeautiful', 'nps']);
  assert.ok(vm.runInContext('ACHIEVEMENTS.every(a => Array.isArray(a.tiers) && typeof a.progress(calculateStats()) === "number" && !("req" in a))', context));
});

let animationTime = 0;
let animationCallback;
let movementCallback;
let flight;
context.performance = { now: () => animationTime };
context.requestAnimationFrame = callback => { animationCallback = callback; return 1; };
context.cancelAnimationFrame = () => { animationCallback = null; };
context.window.matchMedia = () => ({ matches: false });
context.CoordinateLookups = coordinateLookups;
context.d3.geoContains = () => true;
check('two-point flight fog follows cached great-circle arcs while recorded tracks remain unchanged', () => {
  context.flightArcInput=[[40.64,-73.78],[49.01,2.55]];
  context.flightArcTrack=[[40.64,-73.78],[48,-40],[49.01,2.55]];
  try {
    const arc=vm.runInContext('flightFogRoute(flightArcInput)',context);
    const points=JSON.parse(JSON.stringify(arc));
    assert.equal(points.length,17);
    assert.deepEqual(points[0],context.flightArcInput[0]);
    assert.deepEqual(points[16],context.flightArcInput[1]);
    assert.ok(points[8][0]>50,'Atlantic midpoint should curve north rather than follow a Mercator cylinder');
    assert.equal(vm.runInContext('flightFogRoute(flightArcInput)',context),arc);
    assert.equal(vm.runInContext('flightFogRoute(flightArcTrack)',context),context.flightArcTrack);
    context.flightArcInput=[[35,170],[35,-170]];
    const crossing=JSON.parse(JSON.stringify(vm.runInContext('flightFogRoute(flightArcInput)',context)));
    assert.equal(crossing.length,17);
    assert.ok(crossing.every(([lat,lng])=>Number.isFinite(lat)&&Math.abs(lng)>=170),
      'a dateline flight must take the short arc, not cross Greenwich');
  } finally {
    delete context.flightArcInput;delete context.flightArcTrack;
  }
});
check('boat trips progressively thin ocean fog once per expedition, with a 50% minimum', () => {
  const saved=vm.runInContext('AppState.expeditions',context);
  try {
    for (let count=0;count<=7;count++) {
      context.oceanTripCount=count;
      vm.runInContext(`AppState.expeditions=Array.from({length:oceanTripCount},()=>({
        transitTags:['ferry','flight'],routeLegs:[{mode:'ferry'},{mode:'ferry'}]
      }))`,context);
      assert.equal(vm.runInContext('oceanFogOpacity()',context),
        count===0?0.99:Math.max(0.5,Number((1-count*0.1).toFixed(2))));
    }
    vm.runInContext("AppState.expeditions=[{transitTags:[],routeLegs:[{mode:'ferry'}]}]",context);
    assert.equal(vm.runInContext('oceanFogOpacity()',context),0.9);
    vm.runInContext("AppState.expeditions[0].routeLegs[0].mode='flight'",context);
    assert.equal(vm.runInContext('oceanFogOpacity()',context),0.99);
  } finally {
    context.savedOceanTrips=saved;
    vm.runInContext('AppState.expeditions=savedOceanTrips',context);
    delete context.savedOceanTrips;delete context.oceanTripCount;
  }
});
check('water corridors precede one unblurred cached land stencil and visited punch-outs without political queries', () => {
  const originalContains=context.d3.geoContains;
  const originalPath=context.Path2D;
  let paths=0,projections=0,zoom=4,pan=0;
  context.Path2D=class {
    constructor(){paths++;this.rings=0;}
    moveTo(){this.rings++;} lineTo(){} closePath(){}
  };
  const operations=[],landPaths=[];
  const point=(x,y)=>({x,y,round(){return this;},subtract(other){return point(x-other.x,y-other.y);}});
  context.oceanMap={options:{crs:{scale:()=>4096}},getZoom:()=>zoom,
    project([lat,lng]){projections++;return point(lng,lat);},
    latLngToContainerPoint:([lat,lng])=>point(lng+pan,lat)};
  context.oceanCtx={
    setTransform(){},clearRect(){},save(){},restore(){},
    translate(x,y){operations.push(['translation',x,y]);},beginPath(){},
    moveTo(){},lineTo(){},closePath(){},
    fillRect(){operations.push(['base',this.globalCompositeOperation,this.fillStyle]);},
    fill(path,rule){
      operations.push(['land',this.globalCompositeOperation,this.fillStyle,this.shadowColor,this.shadowBlur,rule]);
      if(this.globalCompositeOperation==='source-over') landPaths.push(path);
    },
    stroke(){operations.push(['stroke',this.globalCompositeOperation,this.lineWidth,this.strokeStyle,this.shadowBlur]);},
    createRadialGradient(){return {addColorStop(){}};},
    arc(){operations.push(['visited',this.globalCompositeOperation]);}
  };
  context.CoordinateLookups={...coordinateLookups,politicalRegion(){
    throw new Error('Fog rendering must not query political polygons');
  }};
  context.d3.geoContains=()=>{throw new Error('Fog rendering must not test polygon containment');};
  try {
    vm.runInContext(`
      globalThis.ferryFogSaved={map,fogCtx,coordinateIndexes,PARKS,worldGeoJson,usaRegionGeoJson,
        microStateGeoJson,microStateCatalog,state:{...AppState}};
      applyPassport(migratePassport({}));
      AppState.mode='rpg';AppState.currentTab='map';
      map=oceanMap;fogCtx=oceanCtx;microStateCatalog=[];
      coordinateIndexes={countries:[],states:[],counties:[],microStates:[]};
      const landFixture=()=>({geometry:{type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,0]]]}});
      worldGeoJson=[landFixture()];usaRegionGeoJson=[landFixture()];microStateGeoJson=[landFixture()];
      PARKS=[{id:'ferryfog_park',lat:0,lng:0}];AppState.pins={ferryfog_park:'v'};
      AppState.homeBase={lat:0,lng:0,radiusKm:10};
      drawFogOfWar();
    `,context);
    assert.equal(vm.runInContext('oceanFogOpacity()',context),0.99);
    assert.equal(operations.filter(op=>op[0]==='base').length,1);
    assert.equal(operations.filter(op=>op[0]==='land' && op[1]==='source-over').length,0);
    operations.length=0;
    vm.runInContext(`
      AppState.expeditions=[{...testExpedition,parkIds:[],customPoiIds:[],countyIds:[],
        transitTags:['ferry'],routeCoords:[[0,0],[0,1]],
        routeLegs:[{mode:'ferry',routeSource:'direct',routeCoords:[[0,0],[0,1]],countyIds:[]}]}];
      drawFogOfWar();
    `,context);
    assert.equal(vm.runInContext('oceanFogOpacity()',context),0.9);
    assert.deepEqual(operations.find(op=>op[0]==='base'),['base','source-over','rgba(235, 239, 245, 0.9)']);
    const strokes=operations.filter(op=>op[0]==='stroke');
    assert.equal(strokes.length,1);
    assert.equal(strokes[0][1],'destination-out');
    assert.equal(strokes[0][2],vm.runInContext('calculatePixelRadius(0,160.934)*2',context));
    assert.equal(strokes[0][3],'rgba(0, 0, 0, 1)');
    assert.equal(strokes[0][4],12);
    const land=operations.filter(op=>op[0]==='land' && op[1]==='source-over');
    assert.equal(land.length,3,'one combined stencil is filled once for each world copy');
    assert.equal(new Set(landPaths).size,1);
    assert.equal(landPaths[0].rings,3,'all three atlas sources must contribute to the same path');
    assert.deepEqual(operations.filter(op=>op[0]==='translation').map(op=>op.slice(1)),[
      [-4096,0],[0,0],[4096,0]
    ]);
    assert.deepEqual(JSON.parse(JSON.stringify(land[0].slice(1))),
      ['source-over','rgba(235, 239, 245, 0.99)','transparent',0,'nonzero']);
    assert.ok(operations.findIndex(op=>op[0]==='stroke')<operations.findIndex(op=>op[0]==='land'));
    const firstVisit=operations.findIndex(op=>op[0]==='visited');
    assert.ok(firstVisit>findLastIndex(operations,op=>op[0]==='land' && op[1]==='source-over'));
    const firstProjections=projections;
    assert.equal(paths,1);
    vm.runInContext('drawFogOfWar()',context);
    assert.equal(paths,1,'all atlas land must reuse one projection cache');
    assert.equal(projections,firstProjections+2,'cached route and stencil only project their origins');
    pan=20;
    vm.runInContext('drawFogOfWar()',context);
    assert.equal(paths,1,'panning must not rebuild the stencil');
    assert.equal(projections,firstProjections+4);
    pan=0;
    zoom=5;
    vm.runInContext('drawFogOfWar()',context);
    assert.equal(paths,1,'zoom changes rescale the zoom-0 stencil instead of re-projecting it');
    for (const dataset of ['worldGeoJson','usaRegionGeoJson','microStateGeoJson']) {
      const before=paths;
      vm.runInContext(`${dataset}=[...${dataset}];drawFogOfWar()`,context);
      assert.equal(paths,before+1,`${dataset} replacement invalidates the stencil`);
    }
    const visitedByMode={};
    for(const mode of ['flight','rail','foot']) {
      context.fogTestMode=mode;
      operations.length=0;
      vm.runInContext(`
        AppState.expeditions[0].transitTags=[fogTestMode];
        AppState.expeditions[0].routeLegs[0].mode=fogTestMode;
        AppState.expeditions[0].routeStops=[{kind:'place',id:'dep',name:'Dep',coords:[0,0]},
          {kind:'place',id:'arr',name:'Arr',coords:[0,1]}];
        drawFogOfWar();
      `,context);
      visitedByMode[mode]=operations.filter(op=>op[0]==='visited');
      if(mode==='flight') {
        const lastLand=findLastIndex(operations,op=>op[0]==='land'&&op[1]==='source-over');
        assert.ok(findLastIndex(operations,op=>op[0]==='visited')>lastLand,'airport auras are carved after the land stencil');
      }
      assert.equal(vm.runInContext('oceanFogOpacity()',context),0.99);
      assert.equal(operations.filter(op=>op[0]==='base').length,1);
      assert.equal(operations.filter(op=>op[0]==='stroke').length,mode==='flight'?1:0);
      assert.equal(operations.filter(op=>op[0]==='land'&&op[1]==='source-over').length,mode==='flight'?3:0);
    }
    assert.equal(visitedByMode.flight.length,visitedByMode.rail.length+2,'each flight endpoint clears a small aura');
    assert.ok(visitedByMode.flight.every(op=>op[1]==='destination-out'));
    assert.equal(visitedByMode.foot.length,visitedByMode.rail.length);
    vm.runInContext("AppState.expeditions[0].routeLegs[0].mode='ferry'",context);
    assert.equal(vm.runInContext('oceanFogOpacity()',context),0.9,'mixed itinerary ferry leg thins oceans');
    operations.length=0;
    vm.runInContext('worldGeoJson=null;drawFogOfWar()',context);
    assert.equal(operations.filter(op=>op[0]==='base').length,1,'missing atlas retains the base opacity');
    assert.equal(operations.filter(op=>op[0]==='stroke').length,0,'missing atlas must not clear water across land');
    assert.equal(operations.filter(op=>op[0]==='land'&&op[1]==='source-over').length,0);
    operations.length=0;
    vm.runInContext('AppState.expeditions=[];drawFogOfWar()',context);
    assert.equal(vm.runInContext('oceanFogOpacity()',context),0.99);
    assert.equal(operations.filter(op=>op[0]==='base').length,1);
  } finally {
    vm.runInContext(`
      ({map,fogCtx,coordinateIndexes,PARKS,worldGeoJson,usaRegionGeoJson,
        microStateGeoJson,microStateCatalog}=ferryFogSaved);
      Object.assign(AppState,ferryFogSaved.state);delete globalThis.ferryFogSaved;
    `,context);
    context.d3.geoContains=originalContains;
    context.Path2D=originalPath;
    context.CoordinateLookups=coordinateLookups;
    delete context.fogTestMode;
    delete context.oceanMap;delete context.oceanCtx;
  }
});
context.CoordinateLookups = coordinateLookups;
context.mapFly = (...args) => { flight = args; };
context.mapOnce = (event, callback) => { assert.equal(event, 'moveend'); movementCallback = callback; };
context.L.marker = () => ({ addTo() { return this; }, bindTooltip() {} });
context.L.divIcon = () => ({});
vm.runInContext(`
  applyPassport(migratePassport({})); PARKS=[]; AppState.regions={};
  coordinateIndexes={
    countries:[{feature:{properties:{name:'United States of America'}},bounds:[[-180,-90],[180,90]]}],
    states:[{feature:{properties:{name:'California'}},bounds:[[-180,-90],[180,90]]}],
    counties:[{feature:{id:'06073',properties:{name:'San Diego'}},bounds:[[-180,-90],[180,90]]}]
  };
  onboarding={unlockedAll:false,chosenTools:[]};
  map.once=mapOnce;map.flyTo=mapFly;
`, context);
check('first Citadel marks containing geography Lived, uses a 15-mile diameter, flies at zoom 8 and applies the chosen starter class', () => {
  const originalShowXpFloater = context.showXpFloater;
  const xpGains = [];
  context.showXpFloater = amount => xpGains.push(amount);
  try {
    vm.runInContext("setHometownCoordinates('Test Citadel',37,-120)", context);
  } finally {
    context.showXpFloater = originalShowXpFloater;
  }
  assert.equal(xpGains.length, 1);
  assert.ok(xpGains[0] > 0);
  assert.equal(vm.runInContext('AppState.homeBase.radiusKm', context), 15 * 1.609344 / 2);
  assert.equal(vm.runInContext('AppState.homeBase.countyId', context), '06073');
  assert.equal(vm.runInContext('AppState.counties["06073"]', context), 'l');
  assert.equal(vm.runInContext('AppState.regions["s:California"]', context), 'l');
  assert.equal(vm.runInContext('calculateStats().cls', context), 'Scout');
  vm.runInContext("onboarding.chosenTools=['scratch'];statsCache=null", context);
  assert.equal(vm.runInContext('calculateStats().cls', context), 'Realm Cartographer');
  vm.runInContext("onboarding.chosenTools=[];statsCache=null", context);
  const stats = vm.runInContext('calculateStats()', context);
  assert.equal(stats.xp - stats.statesCount * 10 - stats.countriesCount * 20, 53);
  assert.equal(stats.level, 1);
  assert.equal(stats.nextLevelXp, 200);
  assert.ok(Math.abs(stats.levelProgressPct - (83 / 200 * 100)) < 1e-9);
  assert.equal(flight[1], 8);
  assert.equal(flight[2].duration, 1.8);
  assert.ok(element('toastMsg').textContent.includes('+50'));
});
await checkAsync('automatic Citadel city lookup uses Photon and formats city, state, and country', async () => {
  const originalFetch = context.fetch;
  const originalSetTimeout = context.setTimeout;
  const originalClearTimeout = context.clearTimeout;
  const requests = [];
  context.setTimeout = () => 1;
  context.clearTimeout = () => {};
  context.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    return {
      ok: true,
      json: async () => ({ features: [{ properties: {
        city: 'Seattle', state: 'Washington', country: 'United States'
      } }] })
    };
  };
  try {
    assert.equal(await vm.runInContext('lookupHomeCityName(47.6062,-122.3321)', context),
      'Seattle, Washington, United States');
    const requestUrl = new URL(requests[0].url);
    assert.equal(requestUrl.origin + requestUrl.pathname, 'https://photon.komoot.io/reverse');
    assert.equal(requestUrl.searchParams.get('lat'), '47.6062');
    assert.equal(requestUrl.searchParams.get('lon'), '-122.3321');
    assert.ok(requests[0].options.signal instanceof AbortSignal);
  } finally {
    context.fetch = originalFetch;
    context.setTimeout = originalSetTimeout;
    context.clearTimeout = originalClearTimeout;
  }
});
await checkAsync('automatic Citadel city lookup rejects responses without a city for fallback handling', async () => {
  const originalFetch = context.fetch;
  const originalSetTimeout = context.setTimeout;
  const originalClearTimeout = context.clearTimeout;
  context.setTimeout = () => 1;
  context.clearTimeout = () => {};
  context.fetch = async () => ({
    ok: true,
    json: async () => ({ features: [{ properties: { name: 'Highway 1', osm_key: 'highway' } }] })
  });
  try {
    await assert.rejects(vm.runInContext('lookupHomeCityName(47.6062,-122.3321)', context),
      /could not identify a city/i);
  } finally {
    context.fetch = originalFetch;
    context.setTimeout = originalSetTimeout;
    context.clearTimeout = originalClearTimeout;
  }
});
await checkAsync('automatic Citadel detection saves Home Sanctuary and reports Photon lookup failures', async () => {
  const originalFetch = context.fetch;
  const originalSetTimeout = context.setTimeout;
  const originalClearTimeout = context.clearTimeout;
  const originalSetHometownCoordinates = context.setHometownCoordinates;
  const originalShowNotification = context.showNotification;
  const originalConsole = context.console;
  const hadNavigator = Object.prototype.hasOwnProperty.call(context, 'navigator');
  const originalNavigator = context.navigator;
  let successCallback;
  const savedNames = [];
  const notifications = [];
  context.setTimeout = () => 1;
  context.clearTimeout = () => {};
  context.fetch = async () => { throw new Error('Photon unavailable'); };
  context.setHometownCoordinates = (name) => {
    savedNames.push(name);
    return true;
  };
  context.showNotification = (...args) => notifications.push(args);
  context.console = { ...console, error() {} };
  context.navigator = {
    geolocation: {
      getCurrentPosition(success, error, options) {
        successCallback = success;
        assert.equal(options.timeout, 15000);
      }
    }
  };
  try {
    element('btnGeoDetect').handlers.click();
    assert.equal(element('btnGeoDetect').disabled, true);
    assert.match(element('homeLookupStatus').textContent, /Waiting for location permission/);
    await successCallback({ coords: { latitude: 47.6062, longitude: -122.3321 } });
    assert.deepEqual(savedNames, ['Home Sanctuary']);
    assert.ok(notifications.some(([title, message]) =>
      title === 'City lookup unavailable' && message.includes('Home Sanctuary')));
    assert.equal(element('btnGeoDetect').disabled, false);
    assert.equal(element('homeLookupStatus').textContent, '');
  } finally {
    context.fetch = originalFetch;
    context.setTimeout = originalSetTimeout;
    context.clearTimeout = originalClearTimeout;
    context.setHometownCoordinates = originalSetHometownCoordinates;
    context.showNotification = originalShowNotification;
    context.console = originalConsole;
    if (hadNavigator) context.navigator = originalNavigator;
    else delete context.navigator;
  }
});
check('Citadel-only XP stays below Level 2 and later thresholds follow the recalibrated curve', () => {
  const progress = vm.runInContext(`({
    homeOnlyMaxLevel: levelFromXp(50 + 10 + 20 + 3),
    levels: [199,200,304,305,479,480,724,725,1039,1040].map(levelFromXp),
    thresholds: [1,2,3,4,5,6].map(xpThresholdForLevel)
  })`, context);
  assert.equal(progress.homeOnlyMaxLevel, 1);
  assert.deepEqual(Array.from(progress.levels), [1,2,2,3,3,4,4,5,5,6]);
  assert.deepEqual(Array.from(progress.thresholds), [0,200,305,480,725,1040]);
});
check('home aura pulses on the existing canvas and settles to the exact saved radius', () => {
  movementCallback();
  assert.equal(vm.runInContext('homeAuraPulseStarted', context), 0);
  animationTime = 450;
  context.fogOperations.length = 0;
  animationCallback();
  const arc = context.fogOperations.find(op => op[0] === 'arc');
  assert.ok(Math.abs(arc[3] - vm.runInContext('calculatePixelRadius(37,TravelLedger.homeRadiusKm)*0.85', context)) < 1e-8);
  assert.equal(context.fogOperations.filter(op => op[0] === 'polygonFill' && op[1] === 'evenodd').length, 0);
  animationTime = 1800;
  animationCallback();
  assert.equal(vm.runInContext('homeAuraPulseStarted', context), null);
  assert.equal(vm.runInContext('homeAuraFrame', context), null);
  context.window.matchMedia = () => ({ matches: true });
  vm.runInContext('pulseHomeAura()', context);
  assert.equal(vm.runInContext('homeAuraPulseStarted', context), 1800);
  assert.notEqual(vm.runInContext('homeAuraFrame', context), null);
  animationTime = 3600;
  animationCallback();
  assert.equal(vm.runInContext('homeAuraPulseStarted', context), null);
  assert.equal(vm.runInContext('homeAuraFrame', context), null);
});
check('changing home never adds another Citadel bonus and oversized saved homes shrink on reload', () => {
  const previousXP = vm.runInContext('calculateStats().xp', context);
  vm.runInContext("setHometownCoordinates('Changed Citadel',38,-121)", context);
  assert.equal(vm.runInContext('calculateStats().xp', context), previousXP);
  assert.ok(!element('toastMsg').textContent.includes('+50'));
  vm.runInContext('saveState();loadPersistedState()', context);
  assert.equal(vm.runInContext('AppState.homeBase.radiusKm', context), travelLedger.homeRadiusKm);
  vm.runInContext('AppState.homeBase.radiusKm=75;saveState();loadPersistedState()', context);
  assert.equal(vm.runInContext('AppState.homeBase.radiusKm', context), travelLedger.homeRadiusKm);
});
check('home storage failures roll back geography and never fly or report success', () => {
  const before = vm.runInContext('JSON.stringify(passportPayload())', context);
  flight = null;
  context.localStorage.setItem = () => { throw new Error('Storage full'); };
  assert.throws(() => vm.runInContext("setHometownCoordinates('Failed Citadel',39,-122)", context), /Storage full/);
  assert.equal(vm.runInContext('JSON.stringify(passportPayload())', context), before);
  assert.equal(flight, null);
  context.localStorage.setItem = (key, value) => { if (key === 'cartovella_state') savedJson = value; };
});
context.AbortSignal = { timeout: () => undefined };
let geocoderCalls = 0;
context.fetch = async () => {
  geocoderCalls++;
  return { ok: true, json: async () => ({features:[{geometry:{type:'Point',coordinates:[-110,40]},properties:{name:'New City'}}]}) };
};
context.document.querySelectorAll = selector => selector === '.quick-city-chip' ? [{
  textContent: 'Seattle', dataset: { name: 'Seattle, WA', lat: '47.6062', lng: '-122.3321' }
}] : [];
element('cityInput').value = 'seattle';
await vm.runInContext('searchHometown()', context);
check('typing even a quick-pick city requires explicit selection instead of assigning home', () => {
  assert.equal(geocoderCalls, 1);
  assert.equal(vm.runInContext('AppState.homeBase.name', context), 'Changed Citadel');
});
element('cityInput').value = 'New City';
await vm.runInContext('searchHometown()', context);
check('unknown city search offers explicit selection and never auto-assigns San Francisco', () => {
  assert.equal(geocoderCalls, 2);
  assert.equal(vm.runInContext('AppState.homeBase.name', context), 'Changed Citadel');
  assert.ok(element('homeLookupStatus').textContent.includes('Choose your city'));
});
context.fetch = async () => ({ ok: true, json: async () => ({features:[{geometry:{type:'Point',coordinates:[0,'']},properties:{name:'Invalid City'}}]}) });
await vm.runInContext('searchHometown()', context);
check('invalid geocoder coordinates show an error and leave the existing home unchanged', () => {
  assert.ok(element('homeLookupStatus').textContent.includes('latitude'));
  assert.equal(vm.runInContext('AppState.homeBase.name', context), 'Changed Citadel');
});
const scratchNodes = [];
let scratchFeatures = [];
const projectionCalls = [];
const generatedScratchPaths = [];
const scratchZoomTransforms = [];
let scratchZoomHandler = null;
function scratchSelection(tag = 'svg', data = []) {
  const node = { tag, attrs: {}, data };
  scratchNodes.push(node);
  return {
    html() { scratchNodes.length = 0; return this; },
    append(tag) { return scratchSelection(tag, node.data); },
    select() { return scratchSelection(); },
    attr(name, value) { node.attrs[name] = typeof value === 'function' ? node.data.map(value) : value; return this; },
    selectAll() { return this; },
    remove() { return this; },
    data(values) { node.data = values; scratchFeatures = values; return this; },
    join() { return this; },
    call(callback, ...args) { callback(this, ...args); return this; },
    on(name, handler) { node[name] = handler; return this; },
    text(value) { node.text = typeof value === 'function' ? node.data.map(value) : value; return this; }
  };
}
context.d3 = {
  ...d3Geo,
  geoContains: () => true, select: () => scratchSelection(),
  geoAlbersUsa: () => ({ fitSize() { projectionCalls.push('usa'); } }),
  geoNaturalEarth1: () => ({ fitSize() { projectionCalls.push('world'); } }),
  zoom: () => {
    const behavior = () => {};
    behavior.extent = () => behavior;
    behavior.scaleExtent = value => { behavior.scale = value; return behavior; };
    behavior.translateExtent = () => behavior;
    behavior.on = (name, handler) => {
      if (name === 'zoom') {
        scratchZoomHandler = handler;
        context.scratchZoomHandler = handler;
      }
      return behavior;
    };
    behavior.transform = (selection, transform) => { scratchZoomTransforms.push(transform); return selection; };
    return behavior;
  },
  zoomIdentity: { toString: () => 'translate(0,0) scale(1)' },
  geoPath: (...args) => args.length ? feature => {
    generatedScratchPaths.push(feature);
    return `path-${feature.id || 'mesh'}`;
  } : d3Geo.geoPath()
};
vm.runInContext(`
  AppState.viewOnly=false;applyPassport(migratePassport({}));
  coordinateIndexes=null;map=null;PARKS=[];
  worldGeoJson=[{id:'001',properties:{name:'Example Nation'}}];
  usaGeoJson=[{id:'06',properties:{name:'California'}}];usaRegionGeoJson=usaGeoJson;
  countyGeoJson=[
    {id:6001,properties:{name:'Alameda'}},{id:'06013',properties:{name:'Contra Costa'}},
    {id:'06041',properties:{name:'Marin'}},{id:'06075',properties:{name:'San Francisco'}}
  ];
  countyGeoJson.forEach(f=>countyFeaturesById[String(f.id).padStart(5,'0')]=f);
  scratchStateMesh={type:'MultiLineString',coordinates:[]};
`, context);
check('all three Scratch Map buttons select their datasets with synchronized active state', () => {
  for (const [id, dataset, count] of [
    ['btnScratchWorld', 'world', 1], ['btnScratchUsa', 'usa', 1], ['btnScratchCounties', 'counties', 4]
  ]) {
    element(id).handlers.click();
    assert.equal(vm.runInContext('AppState.scratchDataset', context), dataset);
    assert.equal(scratchFeatures.length, count);
    assert.ok(element(id).className.includes('bg-blue-600'));
  }
  assert.deepEqual(projectionCalls, ['world', 'usa', 'usa']);
});
check('perf: reopening an unchanged World or US scratch map reuses its projected paths but refreshes statuses', () => {
  element('btnScratchWorld').handlers.click();
  const projectionsBefore = projectionCalls.length;
  generatedScratchPaths.length = 0;
  vm.runInContext("AppState.regions={'c:Example Nation':'v'};renderScratchMap()", context);
  assert.equal(projectionCalls.length, projectionsBefore, 'no re-fit when the dataset is unchanged');
  assert.equal(generatedScratchPaths.length, 0, 'no path regeneration when the dataset is unchanged');
  assert.match(html, /regionPaths\s*\n\s*\.attr\('stroke'/, 'status attributes are refreshed on reused paths');
  vm.runInContext("worldGeoJson=[...worldGeoJson];AppState.regions={};renderScratchMap()", context);
  assert.equal(projectionCalls.length, projectionsBefore + 1, 'a replaced dataset is re-projected');
  element('btnScratchUsa').handlers.click();
  element('btnScratchCounties').handlers.click();
});
check('county scratch view renders all four exact colors and noninteractive faint state mesh', () => {
  generatedScratchPaths.length = 0;
  vm.runInContext("AppState.counties={'06001':'l','06013':'v','06041':'t','06075':'w','99999':'v'};renderedScratchDataset=null;renderedCountyFeatures=null;renderScratchMap()", context);
  const regions = scratchNodes.find(n => n.attrs.class === 'scratch-regions');
  assert.deepEqual(Array.from(regions.attrs.fill), ['#3b82f6', '#10b981', '#64748b', '#ec4899']);
  assert.equal(regions.attrs.stroke[0], '#93c5fd');
  assert.equal(generatedScratchPaths.length, 5);
  vm.runInContext('renderScratchMap()', context);
  assert.equal(generatedScratchPaths.length, 5, 'status refresh should reuse existing county geometry paths');
  const mesh = scratchNodes.find(n => n.attrs.class === 'scratch-state-borders');
  assert.equal(mesh.attrs['pointer-events'], 'none');
  assert.equal(mesh.attrs['stroke-opacity'], 0.35);
  assert.equal(element('scratchStatsLabel').textContent, '2 / 4 Visited/Lived · 1 Transited');
  assert.equal(vm.runInContext('countyScratchZoomBehavior.scale.join(",")', context), '1,12');
  const initialPathCount = generatedScratchPaths.length;
  vm.runInContext('scratchZoomHandler({transform:{toString:()=>"translate(12,8) scale(2)"}})', context);
  assert.equal(vm.runInContext('countyScratchZoom.toString()', context), 'translate(12,8) scale(2)');
  vm.runInContext('renderScratchMap()', context);
  assert.equal(generatedScratchPaths.length, initialPathCount, 'zoom and status refresh should not regenerate county geometry paths');
  element('btnResetScratchCountyZoom').handlers.click();
  assert.equal(scratchZoomTransforms.at(-1), context.d3.zoomIdentity);
  assert.ok(html.includes('id="scratchCountyMapControls"'));
});
check('National Parks dataset stays in Scratch Map and other dataset buttons still return to political maps', () => {
  const renderParks = vm.runInContext('renderNationalParksScratch', context);
  let renders = 0;
  context.parkDatasetRender = () => { renders++; };
  vm.runInContext("renderNationalParksScratch=parkDatasetRender;AppState.currentTab='scratch'", context);
  try {
    element('btnScratchNationalParks').handlers.click();
    assert.equal(vm.runInContext('AppState.scratchDataset', context), 'nationalparks');
    assert.equal(vm.runInContext('AppState.currentTab', context), 'scratch');
    assert.equal(renders, 1);
    assert.ok(element('btnScratchNationalParks').className.includes('bg-blue-600'));
    for (const [button, dataset] of [['btnScratchWorld', 'world'], ['btnScratchUsa', 'usa'], ['btnScratchCounties', 'counties']]) {
      element(button).handlers.click();
      assert.equal(vm.runInContext('AppState.scratchDataset', context), dataset);
      assert.ok(!element('btnScratchNationalParks').className.includes('bg-blue-600'));
    }
  } finally {
    context.renderNationalParksScratch = renderParks;
    vm.runInContext("AppState.currentTab='map'", context);
  }
});
check('countries, states and counties cycle through every manual status independently of travel', () => {
  for (const dataset of ['world', 'usa', 'counties']) {
    vm.runInContext(`AppState.viewOnly=false;applyPassport(migratePassport({}));AppState.scratchDataset='${dataset}';renderScratchMap()`, context);
    for (const next of ['v', 'w', 't', 'l', 'un']) {
      const regions = scratchNodes.find(n => n.attrs.class === 'scratch-regions');
      regions.click({}, regions.data[0]);
      const actual = vm.runInContext('scratchStatuses()[scratchStatusKey(' +
        (dataset === 'world' ? 'worldGeoJson' : dataset === 'usa' ? 'usaGeoJson' : 'countyGeoJson') + '[0])]', context);
      assert.equal(actual || 'un', next, dataset);
      if (dataset === 'counties') {
        assert.equal(vm.runInContext('TravelLedger.clearsFog(countyFogStatuses(false)["06001"])',context),
          ['v','t','l'].includes(next));
      }
      if (dataset === 'counties' && next === 'l') {
        assert.equal(JSON.parse(savedJson).counties['06001'], 'l');
        assert.equal(JSON.parse(savedJson).statusOverrides.counties['06001'], 'l');
        assert.equal(vm.runInContext('AppState.homeBase', context), null);
      }
    }
  }
  assert.ok(!Object.hasOwn(JSON.parse(savedJson).counties, '06001'));
  assert.equal(JSON.parse(savedJson).statusOverrides.counties['06001'], 'un');
});
check('Scratch Map clicks are read-only for shared passports and roll back failed saves', () => {
  vm.runInContext('AppState.viewOnly=true', context);
  vm.runInContext('cycleScratchStatus(countyGeoJson[0])', context);
  assert.equal(vm.runInContext('AppState.counties["06001"]', context), undefined);
  vm.runInContext('AppState.viewOnly=false', context);
  context.localStorage.setItem = () => { throw new Error('Storage full'); };
  vm.runInContext('cycleScratchStatus(countyGeoJson[0])', context);
  assert.equal(vm.runInContext('AppState.counties["06001"]', context), undefined);
  assert.equal(element('toastTitle').textContent, 'Travel record not saved');
  context.localStorage.setItem = (key, value) => { if (key === 'cartovella_state') savedJson = value; };
});
check('manual county status overrides travel-derived status without changing the expedition', () => {
  vm.runInContext("AppState.viewOnly=false;applyPassport(migratePassport({}));AppState.scratchDataset='counties';AppState.expeditions=[{...testExpedition,id:'scratch-trip',countyIds:['06001']}];syncDerivedState();cycleScratchStatus(countyGeoJson[0])", context);
  assert.equal(vm.runInContext('AppState.counties["06001"]', context), 'w');
  assert.equal(vm.runInContext('AppState.expeditions[0].countyIds[0]', context), '06001');
  assert.equal(JSON.parse(savedJson).expeditions[0].countyIds[0], '06001');
  assert.equal(JSON.parse(savedJson).statusOverrides.counties['06001'], 'w');
  for (const [status, expected] of [['w', 't'], ['t', 'l'], ['l', 'un'], ['un', 'v']]) {
    vm.runInContext('cycleScratchStatus(countyGeoJson[0])', context);
    assert.equal(vm.runInContext('AppState.counties["06001"] || "un"', context), expected);
    assert.equal(vm.runInContext('AppState.expeditions[0].countyIds[0]', context), '06001');
  }
});
check('missing county data clears prior statistics and displays explicit retry guidance', () => {
  vm.runInContext('countyGeoJson=null;renderScratchMap()', context);
  assert.equal(element('scratchStatsLabel').textContent, 'Dataset unavailable');
  assert.ok(scratchNodes.some(n => String(n.text).includes('Retry datasets')));
});
check('Chasing Waterfalls is one achievement unlocked after visiting two waterfall locations', () => {
  const waterfalls = JSON.parse(vm.runInContext(`JSON.stringify(
    ACHIEVEMENTS.filter(achievement => achievement.id.startsWith('waterfalls_'))
      .map(achievement => ({ id: achievement.id, title: achievement.tiers[0].title, goal: achievement.tiers[0].goal }))
  )`, context));
  assert.deepEqual(waterfalls, [{ id: 'waterfalls_1', title: 'Chasing Waterfalls', goal: 2 }]);
  for (const count of [0, 1, 2, 3]) {
    context.fallsCount = count;
    vm.runInContext(`
      applyPassport(migratePassport({}));PARKS=[];coordinateIndexes=null;AppState.currentTab='map';
      AppState.customPois=Array.from({length:fallsCount},(_,i)=>({
        ...customLocation,id:'falls_'+i,category:'waterfall',status:i===0?'l':'v'
      }));
      renderPassportView();
    `, context);
    const cards = element('achievementsContainer').innerHTML;
    assert.equal(vm.runInContext('calculateStats().metadataProgress.waterfalls', context), count);
    assert.ok(cards.includes('Chasing Waterfalls'));
    assert.ok(cards.includes('data-achievement-class="waterfalls"'));
    assert.equal(cards.includes(
      `aria-label="Chasing Waterfalls completion" value="${Math.min(count, 2)}" max="2"`
    ), true, `${count}: the single achievement shows progress toward two locations`);
    const description = vm.runInContext(
      `escapeHtml(${JSON.stringify('Visit at least 2 locations with "waterfall" in the name or category')})`,
      context
    );
    assert.equal(cards.includes(description),
      count >= 2,
      `${count}: the achievement description appears once earned`
    );
  }
});
check('traveler archetypes use nature, culture, overland, voyage and pathfinder progress', () => {
  vm.runInContext(`
    applyPassport(migratePassport({}));
    coordinateIndexes=null;
    PARKS=[
      {id:'nature-park',designation:'National Park',states:['California'],biomes:[]},
      {id:'historic-site',designation:'National Historic Site',states:[],biomes:[]},
      {id:'monument',designation:'National Monument',states:[],biomes:[]},
      {id:'international-park',designation:'National Park',states:[],intl:true,country:'Canada',countryCode:'CA',biomes:[]}
    ];
    AppState.homeBase={name:'Test',lat:0,lng:0,radiusKm:0,countyId:'06001'};
    AppState.pins={'nature-park':'v','historic-site':'v','monument':'v','international-park':'v'};
    AppState.regions={'s:California':'v','s:Oregon':'l','c:United States of America':'v','c:Canada':'v'};
    AppState.counties={'06001':'v'};
    AppState.customLocations=[
      {id:'nature-poi',name:'Trail',status:'v',source:'Manual',category:'trail',biomes:['5'],
        political:{countries:[],states:[],counties:[]}},
      {id:'photon-city',name:'City',status:'v',source:'Photon',category:'City',biomes:[],
        political:{countries:[],states:[],counties:[]}},
      {id:'museum-poi',name:'Museum',status:'l',source:'Manual',category:'museum',biomes:[],
        political:{countries:[],states:[],counties:[]}},
      {id:'remote-poi',name:'Outpost',status:'v',source:'Manual',category:'outpost',biomes:[],
        political:{countries:[],states:[],counties:[]}}
    ];
    AppState.customPois=[
      ...AppState.customLocations,
      {id:'remote-poi',name:'Outpost',status:'v',source:'Manual',category:'outpost',biomes:[],
        rarityTier:'Deep Cut'}
    ];
    AppState.expeditions=[{...testExpedition,id:'all-modes',transitTags:[],routeCoords:[],routeStops:[],
      routeLegs:['foot','awd','road','rail','flight','ferry'].map(mode=>({mode,routeCoords:[]})),
      reason:'City museum family festival'}];
    statsCache=null;
  `, context);
  const stats = vm.runInContext('calculateStats()', context);
  const axes = stats.archetypes;
  assert.deepEqual(Object.keys(axes), ['Naturalist', 'Culturalist', 'Overlander', 'Voyager', 'Pathfinder']);
  const rareDiscoveryCount = stats.metadataProgress.rarityEntities.filter(entity =>
    ['Uncharted', 'Hidden Gem', 'Deep Cut'].includes(entity.tier)).length;
  const customCoordinateCount = vm.runInContext(
    "AppState.customLocations.filter(place=>place.source!=='Photon').length", context
  );
  const expected = {
    Naturalist: Math.min(1, 3 / 20 + stats.biomesSet.size / 14 + 1 / 8),
    Culturalist: Math.min(1, (2 + 2 + 1) / 12),
    Overlander: Math.min(1, stats.statesCount / 25 + stats.countiesCount / 100 + 1 / 15),
    Voyager: Math.min(1, Math.max(0, stats.countriesCount - 1) / 8 + 1 / 10 + 1 / 10 + 0.08),
    Pathfinder: Math.min(1, rareDiscoveryCount / 10 + customCoordinateCount / 8 + stats.rareBiomesCount / 4)
  };
  for (const name of Object.keys(expected)) assert.equal(axes[name], expected[name], name);

  context.clampedArchetypeTrips = Array.from({length:20},(_,index)=>({
    ...context.testExpedition,id:`clamped-archetype-${index}`,
    transitTags:['foot','awd','road','rail','flight','ferry'],routeLegs:[],
    routeCoords:[],routeStops:[],countyIds:[],parkIds:[],customPoiIds:[],
    reason:'City culture museum festival'
  }));
  context.clampedArchetypePois = Array.from({length:10},(_,index)=>({
    id:`clamped-archetype-poi-${index}`,name:'Remote outpost',status:'v',source:'Manual',
    category:'outpost',rarityTier:'Deep Cut',biomes:[]
  }));
  vm.runInContext(`
    AppState.expeditions=clampedArchetypeTrips;
    AppState.customLocations=clampedArchetypePois;AppState.customPois=clampedArchetypePois;statsCache=null;
  `, context);
  assert.deepEqual(Array.from(Object.values(vm.runInContext('calculateStats().archetypes', context))),
    [1, 1, 1, 1, 1]);
});
check('each leading archetype evolves across its three Explorer Class tiers', () => {
  vm.runInContext(`
    globalThis.archetypeTestSaved={
      state:Object.fromEntries(['homeBase','pins','regions','counties','customLocations','customPois','expeditions']
        .map(key=>[key,AppState[key]])),
      parks:PARKS,countyGeoJson,coordinateIndexes,onboarding,levelFromXp,statsCache
    };
    globalThis.archetypeTestLevel=3;
    levelFromXp=()=>archetypeTestLevel;
  `, context);
  const clearArchetypeState = () => vm.runInContext(`
    AppState.homeBase=null;AppState.pins={};AppState.regions={};AppState.counties={};
    AppState.customLocations=[];AppState.customPois=[];AppState.expeditions=[];
    PARKS=[];countyGeoJson=null;coordinateIndexes=null;
    onboarding={...onboarding,chosenTools:['scratch']};statsCache=null;
  `, context);
  const tracks = [
    {axis:'Naturalist',mode:'foot',reason:'',titles:['Trail Ranger','Alpine Warden','Wilderness Sovereign']},
    {axis:'Culturalist',mode:null,reason:'Museum visit',titles:['Heritage Seeker','Cultural Envoy','Metropolitan Luminary']},
    {axis:'Overlander',mode:'road',reason:'',titles:['Highway Drifter','Pioneer Wayfarer','Continental Overlander']},
    {axis:'Voyager',mode:'flight',reason:'',titles:['Border Hopper','Globetrotter','Grand Cosmopolitan']},
    {axis:'Pathfinder',mode:null,reason:'',titles:['Backcountry Scout','Anomaly Seeker','Keeper of Curiosities']}
  ];
  const levels = [[3,0],[5,0],[6,1],[9,1],[10,2]];
  try {
    for (const track of tracks) {
      for (const [level, tier] of levels) {
        clearArchetypeState();
        context.archetypeTestLevel = level;
        context.archetypeTestTrip = {
          ...context.testExpedition,id:`class-${track.axis}-${level}`,
          transitTags:track.mode ? [track.mode] : [],routeLegs:[],routeCoords:[],routeStops:[],
          countyIds:[],parkIds:[],customPoiIds:[],reason:track.reason
        };
        context.archetypeTestPoi = track.axis === 'Pathfinder' ? {
          id:'class-pathfinder-poi',name:'Remote outpost',status:'v',source:'Manual',category:'outpost',
          rarityTier:'Deep Cut',biomes:[]
        } : null;
        vm.runInContext(`
          AppState.expeditions=[archetypeTestTrip];
          AppState.customLocations=archetypeTestPoi?[archetypeTestPoi]:[];
          AppState.customPois=archetypeTestPoi?[archetypeTestPoi]:[];
          statsCache=null;
        `, context);
        const stats = vm.runInContext('calculateStats()', context);
        const leader = Object.entries(stats.archetypes).sort((a, b) => b[1] - a[1])[0][0];
        assert.equal(leader, track.axis, `${track.axis} leads at Level ${level}`);
        assert.equal(stats.cls, track.titles[tier], `${track.axis} class at Level ${level}`);
      }
    }

    clearArchetypeState();
    context.archetypeTestLevel = 2;
    vm.runInContext("AppState.homeBase={name:'Test',lat:0,lng:0,radiusKm:0};", context);
    context.archetypeTestTrip = {
      ...context.testExpedition,id:'starter-class',transitTags:['foot'],routeLegs:[],
      routeCoords:[],routeStops:[],countyIds:[],parkIds:[],customPoiIds:[]
    };
    vm.runInContext('AppState.expeditions=[archetypeTestTrip];statsCache=null', context);
    assert.equal(vm.runInContext('calculateStats().cls', context), 'Realm Cartographer');
  } finally {
    vm.runInContext(`
      (()=>{const saved=archetypeTestSaved;
        Object.assign(AppState,saved.state);
        PARKS=saved.parks;countyGeoJson=saved.countyGeoJson;coordinateIndexes=saved.coordinateIndexes;
        onboarding=saved.onboarding;levelFromXp=saved.levelFromXp;statsCache=saved.statsCache;
        delete globalThis.archetypeTestSaved;delete globalThis.archetypeTestLevel;
        delete globalThis.archetypeTestTrip;delete globalThis.archetypeTestPoi;
      })();
    `, context);
  }
});
check('balanced archetype progress unlocks its hidden three-tier class track', () => {
  vm.runInContext(`
    globalThis.archetypeTestSaved={
      state:Object.fromEntries(['homeBase','pins','regions','counties','customLocations','customPois','expeditions']
        .map(key=>[key,AppState[key]])),
      parks:PARKS,countyGeoJson,coordinateIndexes,onboarding,levelFromXp,statsCache
    };
    globalThis.archetypeTestLevel=3;
    levelFromXp=()=>archetypeTestLevel;
    AppState.homeBase=null;AppState.pins={};AppState.regions={};AppState.counties={};
    AppState.customLocations=[];AppState.customPois=[];AppState.expeditions=[];
    PARKS=[];countyGeoJson=null;coordinateIndexes=null;
    onboarding={...onboarding,chosenTools:['scratch']};
  `, context);
  const balancedTrip = (id, mode, reason = '') => ({
    ...context.testExpedition,id,transitTags:mode ? [mode] : [],routeLegs:[],
    routeCoords:[],routeStops:[],countyIds:[],parkIds:[],customPoiIds:[],reason
  });
  const trips = [
    ...Array.from({length:4},(_,i)=>balancedTrip(`balanced-foot-${i}`,'foot')),
    ...Array.from({length:4},(_,i)=>balancedTrip(`balanced-road-${i}`,'road')),
    ...Array.from({length:4},(_,i)=>balancedTrip(`balanced-culture-${i}`,null,'museum festival')),
    ...Array.from({length:4},(_,i)=>balancedTrip(`balanced-flight-${i}`,'flight'))
  ];
  const pois = ['a','b'].map(id=>({
    id:`balanced-${id}`,name:'Remote outpost',status:'v',source:'Manual',category:'outpost',
    rarityTier:'Deep Cut',biomes:[]
  }));
  context.balancedTrips=trips;
  context.balancedPois=pois;
  try {
    vm.runInContext(`
      AppState.expeditions=balancedTrips;AppState.customLocations=balancedPois;AppState.customPois=balancedPois;
      statsCache=null;
    `, context);
    for (const [level, expectedClass] of [
      [3,'Renaissance Wayfarer'],[6,'Grand Polymath'],[10,'Cartographer Royale']
    ]) {
      context.archetypeTestLevel = level;
      vm.runInContext('statsCache=null', context);
      const stats = vm.runInContext('calculateStats()', context);
      const sorted = Object.values(stats.archetypes).sort((a, b) => b - a);
      assert.ok(sorted.slice(0, 4).every(value => value >= 0.25));
      assert.ok(sorted[3] >= sorted[0] * 0.65);
      assert.equal(stats.cls, expectedClass, `balanced class at Level ${level}`);
      assert.equal(stats.avatar, 'phosphor:compassRose');
    }
    assert.equal(
      vm.runInContext('calculateStats().titleDesc', context),
      'Master of every horizon—equally at home in wild parks, storied cities, open highways, and distant lands.'
    );
  } finally {
    vm.runInContext(`
      (()=>{const saved=archetypeTestSaved;
        Object.assign(AppState,saved.state);
        PARKS=saved.parks;countyGeoJson=saved.countyGeoJson;coordinateIndexes=saved.coordinateIndexes;
        onboarding=saved.onboarding;levelFromXp=saved.levelFromXp;statsCache=saved.statsCache;
        delete globalThis.archetypeTestSaved;delete globalThis.archetypeTestLevel;
        delete globalThis.balancedTrips;delete globalThis.balancedPois;
      })();
    `, context);
  }
});
check('traveler radar labels fit inside the SVG viewBox', () => {
  context.radarAxes = {
    Naturalist:0.1,Culturalist:0.2,Overlander:0.3,Voyager:0.4,Pathfinder:0.5
  };
  vm.runInContext('renderRadarChart(radarAxes)', context);
  const markup = element('radarSvg').innerHTML;
  const labels = [...markup.matchAll(/<text x="([-\d.]+)" y="([-\d.]+)"[^>]*font-size="9.5"[^>]*>([^<]+)<\/text>/g)];
  assert.deepEqual(labels.map(match => match[3]),
    ['Naturalist', 'Culturalist', 'Overlander', 'Voyager', 'Pathfinder']);
  for (const [, x, , label] of labels) {
    const estimatedWidth = label.length * 9.5 * 0.58;
    assert.ok(Number(x) - estimatedWidth / 2 >= 0, `${label} does not clip on the left`);
    assert.ok(Number(x) + estimatedWidth / 2 <= 240, `${label} does not clip on the right`);
  }
});
vm.runInContext(`
  applyPassport(migratePassport({}));PARKS=[{id:'pulse',name:'Pulse Park',lat:37,lng:-120,biomes:[],states:[]}];
  countyGeoJson=null;coordinateIndexes=null;AppState.currentTab='map';
  map={options:{crs:{scale:zoom=>256*2**zoom}},getZoom:()=>8,
    getBounds:()=>({pad:()=>({contains:()=>true})}),
    latLngToContainerPoint:()=>({x:100,y:100}),removeLayer(){}};
`, context);
context.window.matchMedia = () => ({ matches: false });
animationTime = 0;
check('new full park visits pulse for 1200ms without retriggering visited to lived promotion', () => {
  vm.runInContext("setPinStatus('pulse','v')", context);
  assert.equal(vm.runInContext('discoveryPulses.get("park:pulse")', context), 0);
  context.fogOperations.length = 0;
  animationTime = 600;
  animationCallback();
  const radius = context.fogOperations.find(op => op[0] === 'arc')[3];
  assert.ok(radius < vm.runInContext('calculatePixelRadius(37,85)', context));
  vm.runInContext("setPinStatus('pulse','l')", context);
  assert.equal(vm.runInContext('discoveryPulses.get("park:pulse")', context), 0);
  animationTime = 1200;
  animationCallback();
  assert.equal(vm.runInContext('discoveryPulses.size', context), 0);
  assert.equal(vm.runInContext('discoveryFrame', context), null);
  assert.equal(vm.runInContext('fogCtx.globalAlpha', context), 1);
});
check('new custom POI saves and expedition promotions trigger pulses only after successful persistence', () => {
  animationTime = 2000;
  vm.runInContext("addCustomPoi({...customLocation,id:'poi_pulse',status:'v'})", context);
  assert.equal(vm.runInContext('discoveryPulses.get("poi:poi_pulse")', context), 2000);
  vm.runInContext("addCustomPoi({...customLocation,id:'poi_transit',status:'t'})", context);
  assert.equal(vm.runInContext('discoveryPulses.has("poi:poi_transit")', context), false);
  vm.runInContext("addExpedition({...testExpedition,id:'pulse-exp',countyIds:[],parkIds:[],customPoiIds:['poi_transit']})", context);
  assert.equal(vm.runInContext('discoveryPulses.has("poi:poi_transit")', context), true);
  context.localStorage.setItem = () => { throw new Error('Storage full'); };
  assert.throws(() => vm.runInContext("addCustomPoi({...customLocation,id:'poi_fail',status:'v'})", context), /Storage full/);
  assert.equal(vm.runInContext('discoveryPulses.has("poi:poi_fail")', context), false);
  context.localStorage.setItem = (key, value) => { if (key === 'cartovella_state') savedJson = value; };
  animationTime = 3200;
  animationCallback();
});
check('reduced-motion preference does not block discovery pulses, while classic mode still does', () => {
  context.window.matchMedia = () => ({ matches: true });
  vm.runInContext("addCustomPoi({...customLocation,id:'poi_reduced',status:'v'})", context);
  assert.equal(vm.runInContext('discoveryPulses.has("poi:poi_reduced")', context), true);
  animationTime = 4400;
  animationCallback();
  assert.equal(vm.runInContext('discoveryPulses.size', context), 0);
  context.window.matchMedia = () => ({ matches: false });
  vm.runInContext("AppState.mode='classic';addCustomPoi({...customLocation,id:'poi_classic',status:'v'})", context);
  assert.equal(vm.runInContext('discoveryPulses.size', context), 0);
  assert.equal(vm.runInContext('discoveryPulses.has("poi:poi_classic")', context), false);
  context.fogOperations.length = 0;
  vm.runInContext('drawFogOfWar()', context);
  assert.ok(!context.fogOperations.some(op => op[0] === 'fill'));
  vm.runInContext("AppState.mode='rpg';drawFogOfWar()", context);
  assert.ok(context.fogOperations.some(op => op[0] === 'fill'));
  if (vm.runInContext('oceanFogOpacity()<0.99 && !!worldGeoJson?.length',context)) {
    assert.ok(context.fogOperations.some(op=>op[0]==='polygonFill' && op[1]==='nonzero' && op[2]===0));
  }
});
check('NPS discovery pulses preserve boundary geometry while animating opacity and perimeter feather', () => {
  animationTime = 4000;
  vm.runInContext(`
    applyPassport(migratePassport({}));AppState.currentTab='map';
    PARKS=[{id:'pulse',name:'Boundary Park',lat:37,lng:-120,biomes:[],states:[]}];
    npsBoundariesByCode.pulse=[{type:'Polygon',coordinates:[[[-120,37],[-119,37],[-119,38],[-120,37]]]}];
    fogCtx.fill=rule=>fogOperations.push(['boundaryFill',rule,fogCtx.globalAlpha,fogCtx.shadowBlur]);
    setPinStatus('pulse','v');
  `, context);
  const geometry = vm.runInContext('JSON.stringify(npsBoundariesByCode.pulse)', context);
  context.fogOperations.length = 0;
  animationTime = 4600;
  animationCallback();
  const fill = context.fogOperations.find(op => op[0] === 'boundaryFill' && op[1] === 'evenodd');
  assert.ok(fill[2] < 1 && fill[2] >= 0.8);
  assert.ok(fill[3] < vm.runInContext('calculatePixelRadius(37,10)', context));
  assert.equal(vm.runInContext('JSON.stringify(npsBoundariesByCode.pulse)', context), geometry);
  assert.equal(vm.runInContext('fogCtx.globalAlpha', context), 1);
  animationTime = 5200;
  animationCallback();
  assert.equal(vm.runInContext('discoveryPulses.size', context), 0);
});
check('destination type groups use official designations, preserving combined categories and separate sources', () => {
  for (const [designation, expected] of [
    ['National Park', ['parks']], ['National Park & Preserve', ['parks','preserves']],
    ['National and State Parks', ['parks']], ['National Parks', ['parks']],
    ['National Monument & Preserve', ['monuments','preserves']],
    ['Part of Statue of Liberty National Monument', ['monuments']],
    ['National Historical Park', ['historic']], ['National Historic Trail', ['historic','trails']],
    ['National Battlefield Park', ['battlefields']], ['National Military Park', ['battlefields']],
    ['National Seashore', ['shores']], ['National Lakeshore', ['shores']],
    ['National River & Recreation Area', ['recreation','rivers']], ['Memorial Parkway', ['memorials','parkways']],
    ['Affiliated Area', ['other']], ['', ['other']]
  ]) {
    context.typeFixture = { designation };
    assert.deepEqual(Array.from(vm.runInContext('bucketDestinationTypes(typeFixture)', context)), expected, designation);
  }
  assert.deepEqual(Array.from(vm.runInContext('bucketDestinationTypes({intl:true})', context)), ['parks','international']);
  assert.deepEqual(Array.from(vm.runInContext('bucketDestinationTypes({custom:true,intl:true})', context)), ['custom']);
  assert.deepEqual(Array.from(vm.runInContext('bucketDestinationTypes({custom:true,category:"City"})', context)), ['custom','cities']);
  assert.equal(vm.runInContext('matchesBucketType({custom:true,category:"City"},"cities")', context), true);
  assert.deepEqual(Array.from(vm.runInContext('bucketDestinationTypes({name:"National Monument",designation:"Park"})', context)), ['other']);
});
const originalPhotonFetch = context.fetch;
context.fetch = async url => {
  if (String(url).includes('/rest/v1/cartovella_rarity_cache')) {
    return { ok: true, status: 200, json: async () => [] };
  }
  assert.ok(url.includes('osm_tag=place%3Acity'));
  assert.ok(url.includes('osm_tag=place%3Aisland'));
  return {
    ok: true,
    json: async () => ({ features: [
      { type: 'Feature', geometry: { type: 'Point', coordinates: [-135.33, 57.05] },
        properties: { osm_key: 'place', osm_value: 'city', osm_type: 'N', osm_id: 12345,
          name: 'Sitka', state: 'Alaska', country: 'United States', countrycode: 'us' } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [-135.4, 57.1] },
        properties: { osm_key: 'place', osm_value: 'hamlet', osm_type: 'N', osm_id: 12346,
          name: 'Jamestown Bay', state: 'Alaska', country: 'United States' } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [-135.33, 57.05] },
        properties: { osm_key: 'tourism', osm_value: 'attraction', osm_type: 'N', osm_id: 12347,
          name: 'Ignored attraction' } }
    ] })
  };
};
vm.runInContext("AppState.currentTab='bucketlist';", context);
element('bucketSearch').value = 'Sitka';
await vm.runInContext('searchBucketPhotonCities("Sitka", ++bucketPhotonSearchVersion)', context);
check('ledger Photon search filters populated places and renders one-click status options', () => {
  assert.equal(vm.runInContext('bucketPhotonResults.length', context), 3);
  const matches = element('bucketCityMatchesList').innerHTML;
  assert.ok(matches.includes('Sitka'));
  assert.ok(matches.includes('Jamestown Bay'));
  assert.ok(matches.includes('Ignored attraction'));
  for (const status of ['v', 'w', 't', 'l']) assert.ok(matches.includes(`data-photon-status="${status}"`));
  vm.runInContext("document.getElementById('bucketFilterType').value='parks';renderBucketCityMatches()", context);
  assert.ok(element('bucketCityMatchesList').innerHTML.includes('Ignored attraction'));
  assert.ok(!element('bucketCityMatchesList').innerHTML.includes('Sitka'));
  vm.runInContext("document.getElementById('bucketFilterType').value='custom';renderBucketCityMatches()", context);
  assert.ok(element('bucketCityMatchesList').innerHTML.includes('Sitka'));
});
const originalCityHelpers = vm.runInContext('({ addCustomPoi, renderParkMarkers, drawFogOfWar, updateAllUI, showNotification, cachedPoliticalAt, cachedBiomeAt, cachedBiomeRegionAt, coordinateIndexes, commitLedger, customPois:AppState.customPois, lookupCoordinate:CoordinateLookups.lookupCoordinate, cachedRarity:CoordinateLookups.cachedRarity, lookupRarityWithFallback:CoordinateLookups.lookupRarityWithFallback })', context);
try {
  vm.runInContext(`
    coordinateIndexes={countries:[{}],states:[{}],counties:[{}],ecoregions:[{}]};
    AppState.customPois=[];
    cityLookupCalls=[];
    photonLookupCalls=[];
    photonRarityCalls=[];
    cachedPoliticalAt=(lat,lng)=>{cityLookupCalls.push(['political',lat,lng]);return {
      countries:[],states:[],counties:[{id:'02220',name:'Sitka City and Borough'}]
    };};
    cachedBiomeRegionAt=(lat,lng)=>{cityLookupCalls.push(['biome-region',lat,lng]);return {
      ecoregions:[{id:1,name:'Pacific Coastal Mountains',realm:'Nearctic',biomeId:5}],biomeStatus:'matched'
    };};
    cachedBiomeAt=(lat,lng)=>{cityLookupCalls.push(['biome',lat,lng]);return ['5'];};
    addCustomPoi=poi=>{capturedPhotonCity=poi;AppState.customPois.push(poi);};
    commitLedger=mutate=>mutate();
    CoordinateLookups.lookupCoordinate=async (lat,lng,options)=>{
      photonLookupCalls.push({lat,lng,options});
      return {
        elevationFt:123,rarity:null,rarityTier:'Uncharted',
        political:{countries:['United States'],states:['Alaska'],counties:[{id:'02220',name:'Sitka City and Borough'}]},
        ecoregions:[{id:1,name:'Pacific Coastal Mountains',realm:'Nearctic',biomeId:5}],
        biomes:['5'],biomeStatus:'matched',lookedUpAt:'2026-10-22T00:00:00.000Z'
      };
    };
    CoordinateLookups.cachedRarity=()=>null;
    CoordinateLookups.lookupRarityWithFallback=async (lat,lng)=>{
      photonRarityCalls.push([lat,lng]);
      return CoordinateLookups.normalizeRarity({
        placeName:'Sitka',reviewCount:null,popularityScore:30,rarityTier:'Deep Cut',
        matchedLat:lat,matchedLng:lng,cached:true,source:'Test rarity provider',method:'provider-popularity'
      },lat,lng);
    };
    renderParkMarkers=()=>{};drawFogOfWar=()=>{};updateAllUI=()=>{};showNotification=()=>{};
  `, context);
  await vm.runInContext("savePhotonCity(bucketPhotonResults[0],'w')", context);
  await new Promise(resolve => setImmediate(resolve));
  const city = context.capturedPhotonCity;
  const normalizedCity = travelLedger.normalizePoi(city, coordinateLookups);
  check('Photon place saves offline geography and attaches rarity and elevation lookup results', () => {
    assert.equal(normalizedCity.name, 'Sitka');
    assert.equal(normalizedCity.category, 'City');
    assert.equal(normalizedCity.status, 'w');
    assert.equal(normalizedCity.elevationFt, 123);
    assert.equal(normalizedCity.rarity.rarityTier, 'Deep Cut');
    assert.equal(normalizedCity.rarityTier, 'Deep Cut');
    assert.deepEqual(Array.from(normalizedCity.political.countries), ['United States']);
    assert.deepEqual(Array.from(normalizedCity.political.states), ['Alaska']);
    assert.deepEqual(JSON.parse(JSON.stringify(normalizedCity.political.counties)),
      [{ id: '02220', name: 'Sitka City and Borough' }]);
    assert.deepEqual(Array.from(normalizedCity.biomes), ['5']);
    assert.equal(vm.runInContext('photonLookupCalls.length', context), 1);
    assert.equal(vm.runInContext('photonLookupCalls[0].options.skipRarityLookup', context), true);
    assert.equal(vm.runInContext('photonRarityCalls.length', context), 1);
    assert.equal(vm.runInContext('photonLookupCalls[0].options.rarityEndpoint', context),
      'https://api.devonoverbey.com/rarity');
    assert.deepEqual(Array.from(vm.runInContext('cityLookupCalls.map(call=>call[0])', context)),
      ['political', 'biome-region', 'biome']);
  });
} finally {
  context.originalCityHelpers = originalCityHelpers;
  vm.runInContext(`
    addCustomPoi=originalCityHelpers.addCustomPoi;
    renderParkMarkers=originalCityHelpers.renderParkMarkers;
    drawFogOfWar=originalCityHelpers.drawFogOfWar;
    updateAllUI=originalCityHelpers.updateAllUI;
    showNotification=originalCityHelpers.showNotification;
    cachedPoliticalAt=originalCityHelpers.cachedPoliticalAt;
    cachedBiomeAt=originalCityHelpers.cachedBiomeAt;
    cachedBiomeRegionAt=originalCityHelpers.cachedBiomeRegionAt;
    coordinateIndexes=originalCityHelpers.coordinateIndexes;
    commitLedger=originalCityHelpers.commitLedger;
    AppState.customPois=originalCityHelpers.customPois;
    CoordinateLookups.lookupCoordinate=originalCityHelpers.lookupCoordinate;
    CoordinateLookups.cachedRarity=originalCityHelpers.cachedRarity;
    CoordinateLookups.lookupRarityWithFallback=originalCityHelpers.lookupRarityWithFallback;
    AppState.currentTab='map';
  `, context);
  context.fetch = originalPhotonFetch;
  element('bucketSearch').value = '';
}
vm.runInContext(`
  applyPassport(migratePassport({}));AppState.currentTab='map';
  PARKS=[
    {id:'filter_park',name:'Test National Park',designation:'National Park',lat:14.6543,lng:112.3456,biomes:[],states:['California']},
    {id:'filter_monument',name:'Test Monument',designation:'National Monument',lat:14.7543,lng:112.4456,biomes:[],states:['Utah']},
    {id:'filter_historic',name:'Test Historical Park',designation:'National Historical Park',lat:14.8543,lng:112.5456,biomes:[],states:[]},
    {id:'filter_intl',name:'International Test',intl:true,country:'Canada',biomes:[],lat:51,lng:-115,
      source:InternationalParks.wikidataSource,memberships:[],areaKm2:null,visitorCount:null}
  ];
  AppState.pins={filter_park:'v',filter_monument:'w'};
  AppState.parkRarity={filter_park:{rarity:null,rarityTier:'Hidden Gem'}};
  AppState.customPois=[{...customLocation,id:'poi_filter',status:'v'}];
`, context);
element('bucketSearch').value = '';
element('bucketFilterStatus').value = 'all';
element('bucketFilterType').value = 'all';
vm.runInContext('renderBucketListView()', context);
check('catalog rarity badges appear on Travel Ledger cards and park popups', () => {
  assert.ok(element('bucketListGrid').innerHTML.includes('💎 Hidden Gem'));
  assert.ok(vm.runInContext('createPopupContent(PARKS[0])', context).includes('💎 Hidden Gem'));
  assert.ok(element('bucketListGrid').innerHTML.includes('🥾 Beaten Path'));
  const regionalStaplePopup = vm.runInContext('createPopupContent(PARKS[1])', context);
  assert.ok(regionalStaplePopup.includes('ph-compass-rose'));
  assert.ok(regionalStaplePopup.includes('Regional Staple'));
});
const originalCatalogRenderHelpers = vm.runInContext('({lookupRarityWithFallback:CoordinateLookups.lookupRarityWithFallback,showNotification})', context);
try {
  vm.runInContext(`
    catalogRenderRarityCalls=0;catalogRenderNotices=[];
    CoordinateLookups.lookupRarityWithFallback=async ()=>{
      catalogRenderRarityCalls++;
      throw new Error('signal timed out');
    };
    showNotification=(...args)=>catalogRenderNotices.push(args);
    renderBucketListView();
    createPopupContent(PARKS[0]);
    renderExpeditionHistory();
  `, context);
  await new Promise(resolve => setImmediate(resolve));
  check('rendering catalog parks and trip history is offline and produces no rarity timeout toasts', () => {
    assert.equal(vm.runInContext('catalogRenderRarityCalls', context), 0);
    assert.equal(vm.runInContext('catalogRenderNotices.length', context), 0);
  });
} finally {
  context.originalCatalogRenderHelpers = originalCatalogRenderHelpers;
  vm.runInContext(`
    CoordinateLookups.lookupRarityWithFallback=originalCatalogRenderHelpers.lookupRarityWithFallback;
    showNotification=originalCatalogRenderHelpers.showNotification;
    delete globalThis.originalCatalogRenderHelpers;
  `, context);
}
const savedCatalogItinerary = vm.runInContext('JSON.stringify({expeditions:AppState.expeditions,parkRarity:AppState.parkRarity})', context);
try {
  vm.runInContext(`
    AppState.parkRarity={};
    AppState.expeditions=[{
      ...testExpedition,routeCoords:[[14.6543,112.3456]],transitTags:[],
      routeStops:[{kind:'park',id:'filter_park',name:'Test National Park',coords:[14.6543,112.3456]}],
      routeLegs:[],parkIds:['filter_park'],customPoiIds:[],countyIds:[]
    }];
    renderExpeditionHistory();
  `, context);
  check('catalog park itinerary stops display deterministic offline rarity badges', () => {
    assert.ok(element('travelLogFeed').innerHTML.includes('🥾 Beaten Path'));
  });
} finally {
  context.savedCatalogItinerary = savedCatalogItinerary;
  vm.runInContext(`
    const saved=JSON.parse(savedCatalogItinerary);
    AppState.expeditions=saved.expeditions;
    AppState.parkRarity=saved.parkRarity;
    renderExpeditionHistory();
    delete globalThis.savedCatalogItinerary;
  `, context);
}
vm.runInContext('AppState.parkRarity={}', context);
check('type filter change renders only matching destinations and updates result count', () => {
  element('bucketFilterType').value = 'parks';
  element('bucketFilterType').handlers.change();
  const cards = element('bucketListGrid').innerHTML;
  assert.ok(cards.includes('Test National Park'));
  assert.ok(cards.includes('International Test'));
  assert.ok(!cards.includes('Test Monument'));
  assert.ok(!cards.includes('Test Historical Park'));
  assert.ok(!cards.includes('Colosseum'));
  assert.equal(element('bucketResultsCount').textContent, '2 / 5 destinations match · Showing 1–2');
});
check('type, search and status filters combine and remain selected after marking a destination', () => {
  element('bucketFilterType').value = 'monuments';
  element('bucketFilterStatus').value = 'w';
  element('bucketSearch').value = 'test';
  vm.runInContext('renderBucketListView()', context);
  assert.ok(element('bucketListGrid').innerHTML.includes('Test Monument'));
  assert.equal(element('bucketResultsCount').textContent, '1 / 5 destinations match · Showing 1–1');
  context.window.matchMedia = () => ({ matches: true });
  vm.runInContext("AppState.currentTab='bucketlist';setPinStatus('filter_monument','v')", context);
  assert.ok(element('bucketListGrid').innerHTML.includes('No destination matches'));
  assert.equal(element('bucketFilterType').value, 'monuments');
  assert.equal(element('bucketFilterStatus').value, 'w');
  assert.equal(element('bucketResultsCount').textContent, '0 / 5 destinations match · Showing 0–0');
});
check('international, custom and all type options keep separate destinations discoverable', () => {
  element('bucketFilterStatus').value = 'all';
  element('bucketSearch').value = '';
  for (const [type, count, name] of [
    ['international',1,'International Test'], ['custom',1,'Colosseum'], ['all',5,'Test Historical Park']
  ]) {
    element('bucketFilterType').value = type;
    element('bucketFilterType').handlers.change();
    assert.ok(element('bucketListGrid').innerHTML.includes(name));
    assert.equal(element('bucketResultsCount').textContent, `${count} / 5 destinations match · Showing 1–${count}`);
  }
});
check('US national parks and all NPS filters explicitly exclude international and custom entries', () => {
  element('bucketSearch').value = '';
  element('bucketFilterStatus').value = 'all';
  for (const [type, count, shown, hidden] of [
    ['nps-parks', 1, 'Test National Park', ['International Test','Test Monument','Test Historical Park','Colosseum']],
    ['nps', 3, 'Test Monument', ['International Test','Colosseum']],
    ['monuments', 1, 'Test Monument', ['International Test','Test National Park']]
  ]) {
    element('bucketFilterType').value = type;
    element('bucketFilterType').handlers.change();
    assert.ok(element('bucketListGrid').innerHTML.includes(shown));
    for (const name of hidden) assert.ok(!element('bucketListGrid').innerHTML.includes(name));
    assert.equal(element('bucketResultsCount').textContent, `${count} / 5 destinations match · Showing 1–${count}`);
  }
  assert.equal(vm.runInContext('matchesBucketType({intl:true,designation:"National Park"},"nps-parks")', context), false);
  assert.equal(vm.runInContext('matchesBucketType({custom:true,designation:"National Park"},"nps")', context), false);
  assert.equal(vm.runInContext('matchesBucketType({designation:"National Park & Preserve"},"nps-parks")', context), true);
  assert.equal(vm.runInContext('matchesBucketType({designation:"National Historical Park"},"nps-parks")', context), false);
});
check('real NPS filters return the official catalog exclusively and preserve combined park listings', () => {
  context.realUnits = catalog.normalizeParks(actualSnapshot.data);
  context.realInternational = internationalParks;
  vm.runInContext('PARKS=[...realUnits,...realInternational];AppState.customPois=[]', context);
  element('bucketFilterType').value = 'nps';
  vm.runInContext('renderBucketListView()', context);
  assert.equal(element('bucketResultsCount').textContent, `${actualSnapshot.total} / ${actualSnapshot.total + internationalParks.length} destinations match · Showing 1–50`);
  element('bucketFilterType').value = 'nps-parks';
  vm.runInContext('renderBucketListView()', context);
  const filtered = vm.runInContext('PARKS.filter(p=>matchesBucketType(p,"nps-parks"))', context);
  const expectedParkCodes = actualSnapshot.data.filter(park =>
    /\bNational (?:Park(?:s)?|and State Parks)\b/i.test(park.designation || '') ||
    (!park.designation && park.parkCode === 'npsa')).map(park => park.parkCode).sort();
  assert.deepEqual(Array.from(filtered, park => park.id).sort(), expectedParkCodes);
  assert.ok(filtered.every(p => !p.intl));
  assert.equal(filtered.filter(p => p.id === 'seki').length, 1);
  assert.ok(filtered.some(p => p.id === 'npsa'));
  assert.ok(!element('bucketListGrid').innerHTML.includes('Banff'));
});

check('RPG county hitboxes include manually explored counties; normal clicks never edit', () => {
  const layers = [];
  const panes = {};
  let removed = 0;
  let renderers = 0;
  context.L.svg = () => { renderers++; return {}; };
  context.L.geoJSON = (collection, options) => {
    layers.length = 0;
    for (const feature of collection.features) {
      const layer = {
        feature, styles: [], tooltip: null,
        bindTooltip(tooltip) { this.tooltip = tooltip; },
        setStyle(style) { this.styles.push(style); },
        on(handlers) { this.handlers = handlers; }
      };
      options.onEachFeature(feature, layer);
      layers.push(layer);
    }
    return { addTo() { return this; } };
  };
  context.countyMapMock = {
    getPane: name => panes[name],
    createPane: name => { panes[name] = { style: {} }; },
    removeLayer() { removed++; }
  };
  vm.runInContext(`
    applyPassport(migratePassport({}));AppState.mode='rpg';AppState.currentTab='map';AppState.viewOnly=false;
    coordinateIndexes=null;PARKS=[];countyLayer=null;countyRenderer=null;countyHitboxKey=null;expeditionPicking=false;
    countyGeoJson=[
      {id:'06001',properties:{name:'Alameda'}},
      {id:'06013',properties:{name:'Contra Costa'}},
      {id:'06041',properties:{name:'Marin'}}
    ];
    AppState.counties={'06013':'v','06041':'l'};
    AppState.expeditions=[{...testExpedition,countyIds:['06001']}];
    map=countyMapMock;renderCountyHitboxes();
  `, context);
  assert.deepEqual(layers.map(layer => layer.feature.id), ['06001','06013','06041']);
  assert.ok(layers[0].tooltip().includes('Visited'));
  layers[0].handlers.mouseover();
  assert.equal(layers[0].styles[0].opacity, 0.65);
  const before = vm.runInContext('JSON.stringify(passportPayload())', context);
  layers[0].handlers.click();
  assert.equal(vm.runInContext('JSON.stringify(passportPayload())', context), before);
  vm.runInContext('renderCountyHitboxes()', context);
  assert.equal(removed, 0);
  vm.runInContext('AppState.expeditions=[];renderCountyHitboxes()', context);
  assert.equal(layers.length, 2);
  assert.equal(removed, 1);

  vm.runInContext('expeditionPicking=true;renderCountyHitboxes()', context);
  assert.equal(layers.length, 3);
  for (const layer of layers) {
    const explored = layer.feature.id !== '06001';
    assert.equal(typeof layer.tooltip, explored ? 'function' : 'object');
    layer.handlers.mouseover();
    assert.equal(layer.styles.length, explored ? 1 : 0);
  }
  context.pickedCounties = [];
  const originalAddStop = vm.runInContext('addExpeditionStop', context);
  vm.runInContext("addExpeditionStop=(kind,id)=>pickedCounties.push([kind,id])", context);
  const beforePicking = vm.runInContext('JSON.stringify(passportPayload())', context);
  layers[0].handlers.click();
  assert.deepEqual(Array.from(context.pickedCounties[0]), ['county', '06001']);
  assert.equal(vm.runInContext('JSON.stringify(passportPayload())', context), beforePicking);
  vm.runInContext('AppState.viewOnly=true', context);
  layers[0].handlers.click();
  assert.equal(context.pickedCounties.length, 1);
  context.addExpeditionStop = originalAddStop;
  vm.runInContext('AppState.viewOnly=false;expeditionPicking=false;renderCountyHitboxes()', context);
  assert.equal(layers.length, 2);
  vm.runInContext("AppState.mode='classic';renderCountyHitboxes()", context);
  assert.equal(layers.length, 3);
  assert.ok(layers.every(layer => layer.tooltip));
  assert.equal(renderers, 1);
  vm.runInContext('map=null;countyLayer=null;countyRenderer=null;countyHitboxKey=null', context);
});
check('saved Classic mode restores Travel Ledger, while every main-map entry enables persisted RPG fog', () => {
  const classes = new Map();
  const originalBody = context.document.body.classList;
  const originalHud = element('rpgMapHud').classList;
  const originalMap = element('tabContent-map').classList;
  const originalLedger = element('tabContent-bucketlist').classList;
  const classList = id => ({
    add(name) { classes.set(`${id}:${name}`, true); },
    remove(name) { classes.set(`${id}:${name}`, false); },
    toggle(name, value) { classes.set(`${id}:${name}`, value); }
  });
  context.document.body.classList = classList('body');
  element('rpgMapHud').classList = classList('hud');
  element('tabContent-map').classList = classList('map');
  element('tabContent-bucketlist').classList = classList('ledger');
  const savedOnboarding = vm.runInContext('JSON.stringify(onboarding)', context);
  try {
    vm.runInContext("map=null;onboarding={unlockedAll:true,chosenTools:[]};applyPassport(migratePassport({mode:'classic'}));restoreModeView()", context);
    assert.equal(vm.runInContext('AppState.currentTab', context), 'bucketlist');
    assert.equal(vm.runInContext('AppState.mode', context), 'classic');
    assert.equal(classes.get('body:mode-classic'), true);
    assert.equal(classes.get('hud:hidden'), true);
    assert.equal(classes.get('map:hidden'), true);
    assert.equal(classes.get('ledger:hidden'), false);
    vm.runInContext("switchTab('map')", context);
    assert.equal(vm.runInContext('AppState.mode', context), 'rpg');
    vm.runInContext('flushModeSave()', context);
    assert.equal(JSON.parse(savedJson).mode, 'rpg');
    assert.equal(classes.get('body:mode-classic'), false);
    assert.equal(classes.get('hud:hidden'), false);
    assert.equal(classes.get('map:hidden'), false);
    assert.equal(classes.get('ledger:hidden'), true);
    vm.runInContext('applyPassport(migratePassport(JSON.parse(localStorage.getItem("cartovella_state"))));restoreModeView()', context);
    assert.equal(vm.runInContext('AppState.currentTab', context), 'map');
    assert.equal(vm.runInContext('AppState.mode', context), 'rpg');
    vm.runInContext("onboarding={unlockedAll:false,chosenTools:[]};applyPassport(migratePassport({mode:'classic'}));restoreModeView()", context);
    assert.equal(vm.runInContext('AppState.currentTab', context), 'map',
      'a saved Classic mode never opens the Ledger before onboarding unlocks it');
  } finally {
    vm.runInContext(`onboarding=${savedOnboarding}`, context);
    context.document.body.classList = originalBody;
    element('rpgMapHud').classList = originalHud;
    element('tabContent-map').classList = originalMap;
    element('tabContent-bucketlist').classList = originalLedger;
  }
});
check('travel anywhere grows the starting home circle into its county without changing the saved radius', () => {
  vm.runInContext(`
    applyPassport(migratePassport({
      homeBase:{name:'Home',lat:37,lng:-120,radiusKm:80,countyId:'06073'},
      counties:{'06073':'l','06065':'v'}, pins:{distant:'w'}
    }));
    coordinateIndexes=null;PARKS=[];AppState.mode='rpg';fogZoomAnimating=false;
    fogCtx.fill=rule=>fogOperations.push(['polygonFill',rule]);
    countyFeaturesById['06073']={geometry:{type:'Polygon',coordinates:[[[-120,37],[-119,37],[-119,38],[-120,37]]]}};
    map={options:{crs:{scale:zoom=>256*2**zoom}},getZoom:()=>6,latLngToContainerPoint:()=>({x:0,y:0})};
  `, context);
  for (const [status, expected] of [['w', 0], ['t', 1], ['v', 1], ['l', 1]]) {
    context.fogOperations.length = 0;
    vm.runInContext(`AppState.pins.distant='${status}';drawFogOfWar()`, context);
    assert.equal(context.fogOperations.filter(op => op[0] === 'polygonFill' && op[1] === 'evenodd').length, expected);
    assert.equal(vm.runInContext('AppState.homeBase.radiusKm', context), travelLedger.homeRadiusKm);
    assert.equal(vm.runInContext('AppState.counties["06073"]', context), 'l');
  }
  vm.runInContext('saveState();applyPassport(migratePassport(JSON.parse(localStorage.getItem("cartovella_state"))))', context);
  assert.equal(vm.runInContext('loggedCountyStatuses(false)["06073"]', context), 'l');
  vm.runInContext("AppState.pins={};AppState.expeditions=[testExpedition];", context);
  assert.equal(vm.runInContext('loggedCountyStatuses(false)["06073"]', context), 'l');
  vm.runInContext('AppState.expeditions=[]', context);
  assert.equal(vm.runInContext('loggedCountyStatuses(false)["06073"]', context), undefined);
  vm.runInContext('map=null', context);
});
check('Explorer Profile contains questlines and achievements and both links scroll to their sections', () => {
  const passportStart = html.indexOf('<div id="tabContent-passport"');
  const travelStart = html.indexOf('<div id="tabContent-travel"', passportStart);
  const passport = html.slice(passportStart, travelStart);
  assert.equal((html.match(/id="achievementsContainer"/g) || []).length, 1);
  assert.ok(!html.includes('id="tabContent-achievements"'));
  assert.ok(!html.includes('id="tabContent-questlines"'));
  assert.ok(passport.includes('id="passportQuestlinesSection"'));
  assert.ok(passport.includes('id="questsContainer"'));
  assert.ok(passport.indexOf('id="passportAchievementsSection"') < passport.indexOf('id="passportQuestlinesSection"'));
  assert.ok(passport.includes('id="passportAchievementsSection"'));
  assert.ok(passport.indexOf('id="achievementsContainer"') > passport.indexOf('id="achievementsTitle"'));
  assert.ok(passport.indexOf('id="passportAchievementsSection"') > passport.indexOf('id="cabinetOfCuriositiesSection"'));
  assert.doesNotMatch(html, /data-tab="(?:questlines|achievements)"/);
  vm.runInContext('applyPassport(migratePassport({}));PARKS=[];coordinateIndexes=null;map=null', context);
  const originalTimeout = context.setTimeout;
  const questlinesSection = element('passportQuestlinesSection');
  const achievementSection = element('passportAchievementsSection');
  const originalQuestlinesScroll = questlinesSection.scrollIntoView;
  const originalScroll = achievementSection.scrollIntoView;
  const scrollCalls = [];
  questlinesSection.scrollIntoView = options => scrollCalls.push({ section: 'questlines', ...options });
  achievementSection.scrollIntoView = options => scrollCalls.push({ section: 'achievements', ...options });
  context.setTimeout = callback => { callback(); return 0; };
  try {
    vm.runInContext("switchTab('questlines')", context);
    vm.runInContext("switchTab('achievements')", context);
  } finally {
    context.setTimeout = originalTimeout;
    if (originalQuestlinesScroll === undefined) delete questlinesSection.scrollIntoView;
    else questlinesSection.scrollIntoView = originalQuestlinesScroll;
    if (originalScroll === undefined) delete achievementSection.scrollIntoView;
    else achievementSection.scrollIntoView = originalScroll;
  }
  assert.equal(vm.runInContext('AppState.currentTab', context), 'passport');
  assert.equal(element('tabContent-passport').classList.contains('hidden'), false);
  assert.deepEqual(JSON.parse(JSON.stringify(scrollCalls)), [
    { section: 'questlines', behavior: 'smooth', block: 'start' },
    { section: 'achievements', behavior: 'smooth', block: 'start' }
  ]);
  assert.ok(element('questsContainer').innerHTML.includes('The Mighty 5'));
  assert.ok(element('achievementsContainer').innerHTML.includes('data-achievement-section="unmet"'));
  for (const title of ['Chasing Waterfalls', 'Southern Cross', 'Local Lore', 'Zero Meridian', 'Thin Air', 'Earth Sandwich']) {
    assert.ok(element('achievementsContainer').innerHTML.includes(title), title);
  }
  vm.runInContext(`
    AppState.customPois=[{...customLocation,id:'poi_first_fall',category:'waterfall',status:'v'}];
    updateAllUI();
  `, context);
  assert.ok(element('achievementsContainer').innerHTML.includes('Chasing Waterfalls'));
  assert.ok(element('achievementsContainer').innerHTML.includes('value="1" max="5"'));
  for (const id of ['borderlands', 'offGrid', 'ghostTown', 'dateLine', 'continents']) {
    assert.equal(vm.runInContext(`ACHIEVEMENTS.some(achievement=>achievement.id==='${id}')`, context), false);
  }
});
check('Explorer Profile bento cards and badge summary jump to their matching sections and flags are compact', () => {
  assert.deepEqual([...html.matchAll(/data-profile-scroll-target="([^"]+)"/g)].map(match => match[1]), [
    'passportAchievementsSection',
    'passportFlagsTitle',
    'passportStateFlagsTitle',
    'cabinetOfCuriositiesSection',
    'cabinetOfCuriositiesSection',
    'biomedexContainer',
    'biomedexContainer'
  ]);
  assert.equal([...html.matchAll(/<button[^>]*data-profile-scroll-target=/g)].length, 7);
  assert.match(html, /\.passport-flags\s*\{[^}]*gap:\s*6px/);
  assert.match(html, /\.country-flag img, \.state-flag img\s*\{[^}]*width:\s*32px; height:\s*22px/);
  assert.match(html, /\.country-flag img,\s*\.state-flag img\s*\{[^}]*width:\s*32px;\s*height:\s*22px/);
  assert.match(html, /md:grid-cols-3[^"]*"[^>]*>[\s\S]*?id="passportCountriesSection"[\s\S]*?id="passportStatesSection"/);
  assert.match(html, /data-profile-scroll-target[\s\S]*?scrollIntoView\(\{\s*behavior: 'smooth',\s*block: 'start'/);
});
check('earned badge summary displays complete badge rows before scrolling', () => {
  assert.match(html, /id="earnedAchievementBadges" class="flex max-h-48 flex-wrap gap-2 overflow-y-auto"/);
  assert.match(html, /\.achievement-icon \{\s*display: inline-flex;[\s\S]*?width: 3\.5rem;\s*height: 3\.5rem;/);
});
check('biome milestone classes list 3, total minus one and total tiers at every progress level', () => {
  for (const count of [0, 1, 3, 13, 14]) {
    context.biomeCount = count;
    vm.runInContext(`
      applyPassport(migratePassport({}));PARKS=[];coordinateIndexes=null;
      AppState.customPois=biomeCount ? [{...customLocation,id:'poi_biome_tiers',status:'v',
        biomes:Array.from({length:biomeCount},(_,i)=>String(i+1))}] : [];
      renderAchievementsView();
    `, context);
    const cards = element('achievementsContainer').innerHTML;
    for (const title of ['Junior Ecologist', 'Almost There!', 'Gaia Wanderer']) {
      assert.ok(cards.includes(title), `${count}: ${title}`);
    }
    assert.ok(cards.includes('data-achievement-class="biomeCoverage"'));
  }
  vm.runInContext("BIOMES={...BIOMES,'15':{}}", context);
  assert.equal(vm.runInContext("ACHIEVEMENTS.find(a=>a.id==='almostThere').tiers[0].goal()", context), 14);
  assert.equal(vm.runInContext("ACHIEVEMENTS.find(a=>a.id==='gaiaWanderer').tiers[0].goal()", context), 15);
  vm.runInContext("delete BIOMES['15']", context);
});
check('atlas goals exclude unknown countries and withhold hints below the reveal threshold', () => {
  vm.runInContext(`
    applyPassport(migratePassport({}));PARKS=[];coordinateIndexes=null;
    worldGeoJson=[{properties:{name:'Canada'}},{properties:{name:'United States of America'}}];
    countyGeoJson=[{id:'06073'},{id:'06065'}];
    AppState.regions={'c:Canada':'v','c:Unknown land':'l','c:United States of America':'t'};
    AppState.counties={'06073':'v','06065':'t','99999':'l'};
    renderAchievementsView();
  `, context);
  assert.equal(vm.runInContext('calculateStats().atlasCountriesCount', context), 1);
  assert.equal(vm.runInContext('calculateStats().countiesCount', context), 1);
  assert.equal(vm.runInContext("ACHIEVEMENTS.find(a=>a.id==='worldAtlas').tiers[0].goal(calculateStats())", context), 2);
  const atlasCard = element('achievementsContainer').innerHTML;
  assert.ok(atlasCard.includes('1 / 2 (50%)'));
  assert.ok(!atlasCard.includes('Progress'));
  assert.ok(!atlasCard.includes('The Earth is no longer just a map'));
  assert.ok(!atlasCard.includes('Visit every country/territory represented'));
  assert.ok(atlasCard.includes('./assets/achievements/unmet.png'));
  assert.equal(vm.runInContext("ACHIEVEMENTS.find(a=>a.id==='worldAtlas').title", context), 'How????');
  assert.equal(vm.runInContext("ACHIEVEMENTS.find(a=>a.id==='worldAtlas').tiers[0].title", context), 'How????');
  assert.ok(!element('achievementsContainer').innerHTML.includes(
    'Visit every country/territory represented in the World Nations atlas'
  ));
  vm.runInContext('worldGeoJson=null;countyGeoJson=null;renderAchievementsView()', context);
  assert.ok(!element('achievementsContainer').innerHTML.includes('How????'));
  assert.ok(!element('achievementsContainer').innerHTML.includes('Citizen of the World'));
  assert.ok(!element('achievementsContainer').innerHTML.includes('Manifest Destiny'));
});
check('achievement hints appear at 85 percent, remain blurred until earned, and preserve numbers and rarity art', () => {
  const badges = [];
  const cardContainer = element('achievementsContainer');
  const badgeContainer = element('earnedAchievementBadges');
  const originalBadgeAppend = badgeContainer.appendChild;
  const originalCreate = context.document.createElement;
  const originalNpsCatalogLoaded = vm.runInContext('npsCatalogLoaded', context);
  badgeContainer.appendChild = badge => badges.push(badge);
  context.document.createElement = () => ({
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener() {}
  });
  vm.runInContext('npsCatalogLoaded = true', context);
  const cases = vm.runInContext(`ACHIEVEMENTS.flatMap(achievement => achievement.tiers.map(tier => ({
    id: achievement.id, title: tier.title, desc: tier.desc, rarity: tier.rarity,
    goal: typeof tier.goal === 'function'
      ? tier.goal({npsTotal:474,countyTotal:3231,atlasCountriesTotal:200}) : tier.goal
  })))`, context);
  vm.runInContext(`
    var disclosureTestAchievements = ACHIEVEMENTS.slice();
    var disclosureTestGroups = ACHIEVEMENT_CLASS_GROUPS.slice();
    ACHIEVEMENT_CLASS_GROUPS.splice(0, ACHIEVEMENT_CLASS_GROUPS.length);
  `, context);
  try {
    for (const testCase of cases) {
      context.disclosureTestCase = testCase;
      const secret = ['legendary', 'mythic'].includes(testCase.rarity);
      vm.runInContext(`
        ACHIEVEMENTS.splice(0, ACHIEVEMENTS.length, {
          ...disclosureTestAchievements.find(a => a.id === disclosureTestCase.id),
          progress: s => s.testProgress, tiers: [disclosureTestCase]
        });
      `, context);
      for (const progress of [
        0, testCase.goal / 2, testCase.goal * 0.849, testCase.goal * 0.85, testCase.goal
      ]) {
        badges.length = 0;
        context.disclosureTestProgress = progress;
        vm.runInContext(`
          renderAchievementsView({testProgress:disclosureTestProgress});
          renderEarnedAchievementBadges({testProgress:disclosureTestProgress});
        `, context);
        const cardPosition = cardContainer.innerHTML.indexOf(
          `data-achievement-class="${testCase.id}"`
        );
        const cardStart = cardContainer.innerHTML.lastIndexOf('<article', cardPosition);
        const cardEndPosition = cardContainer.innerHTML.indexOf('</article>', cardPosition);
        const card = cardPosition >= 0 && cardEndPosition >= 0
          ? cardContainer.innerHTML.slice(cardStart, cardEndPosition + '</article>'.length) : '';
        assert.ok(card, testCase.title);
        assert.ok(card.startsWith('<article'), `${testCase.title} has no dropdown when it has one tier`);
        if (progress === 0) {
          assert.ok(cardContainer.innerHTML.includes('data-achievement-section="unmet"'), testCase.title);
          assert.equal(badges.length, 0, testCase.title);
          continue;
        }
        assert.ok(card.includes(testCase.title), `${testCase.title}: ${card}`);
        const unmet = progress < testCase.goal;
        const hintVisible = progress >= testCase.goal * 0.85;
        const escapedDescription = vm.runInContext(`escapeHtml(${JSON.stringify(testCase.desc)})`, context);
        assert.equal(card.includes(escapedDescription), !unmet || hintVisible, testCase.title);
        assert.equal(card.includes('class="text-xs achievement-hint'), unmet && hintVisible, testCase.title);
        assert.equal(card.includes('Achievement hint, blurred until earned'), unmet && hintVisible, testCase.title);
        assert.ok(!card.includes('achievement-redacted'), testCase.title);
        assert.equal(card.includes('achievement-icon-hidden'), false, testCase.title);
        if (!unmet) assert.ok(card.includes('>Complete</span>'), testCase.title);
        assert.ok(!card.includes('Highest earned · Tier 1 of 1'), testCase.title);
        const unmetImage = vm.runInContext('UNMET_ACHIEVEMENT_IMAGE', context);
        assert.equal(card.includes(`./assets/achievements/${unmetImage}`), unmet, testCase.title);
        assert.ok(!card.includes('Progress:'), testCase.title);
        if (unmet && hintVisible) assert.ok(html.includes('.achievement-hint {\n      filter: blur(0.7px);'));
        assert.equal(card.includes('<progress '), !secret || !unmet, testCase.title);
        assert.ok(!card.includes('<details'), `${testCase.title} has no dropdown when it has one tier`);
        if (unmet) {
          const count = (Math.floor(Math.min(progress, testCase.goal) * 10) / 10).toLocaleString('en');
          assert.ok(card.includes(`${count} / ${testCase.goal}`), testCase.title);
          if (!hintVisible) assert.ok(!card.includes(escapedDescription), testCase.title);
          assert.equal(badges.length, 0, testCase.title);
        } else if (progress >= testCase.goal) {
          assert.ok(card.includes('>Complete</span>'), testCase.title);
          assert.ok(!card.includes('Highest earned · Tier 1 of 1'), testCase.title);
          assert.ok(!card.includes('Class title unlocked'), testCase.title);
          assert.equal(badges.length, 1, testCase.title);
          assert.ok(badges[0].attributes.title.includes(testCase.desc), testCase.title);
        } else {
          assert.equal(badges.length, 0, testCase.title);
        }
      }
    }
  } finally {
    vm.runInContext(`
      ACHIEVEMENTS.splice(0, ACHIEVEMENTS.length, ...disclosureTestAchievements);
      ACHIEVEMENT_CLASS_GROUPS.splice(0, ACHIEVEMENT_CLASS_GROUPS.length, ...disclosureTestGroups);
      npsCatalogLoaded = ${originalNpsCatalogLoaded};
    `, context);
    badgeContainer.appendChild = originalBadgeAppend;
    context.document.createElement = originalCreate;
  }
});
check('achievement and XP level-ups notify once while passport imports suppress both', () => {
  const result = vm.runInContext(`(() => {
    const achievements = ACHIEVEMENTS.slice();
    const calculate = calculateStats;
    const synchronize = syncDerivedState;
    const save = saveState;
    const restorePromotions = TravelLedger.restoreExpeditionPromotions;
    const playChime = AudioEngine.playChime;
    const notify = showProgressNotification;
    const timeout = setTimeout;
    const savedOnboarding = JSON.stringify(onboarding);
    const savedViewOnly = AppState.viewOnly;
    const chimes = [], notices = [], timers = [];
    let progress = 0, level = 1;
    AudioEngine.playChime = sound => chimes.push(sound);
    showProgressNotification = (unlocked, reachedLevel, level3Unlocked) => notices.push({
      titles:unlocked.map(tier => tier.title), level:reachedLevel, level3Unlocked
    });
    calculateStats = () => ({testProgress:progress, level});
    syncDerivedState = () => {};
    saveState = () => {};
    TravelLedger.restoreExpeditionPromotions = () => {};
    setTimeout = callback => { timers.push(callback); return timers.length; };
    try {
      AppState.viewOnly = false;
      onboarding = {unlockedAll:false, chosenTools:['scratch','bucketlist']};
      ACHIEVEMENTS.splice(0, ACHIEVEMENTS.length,
        {
          id: 'firstAchievement', progress: stats => stats.testProgress,
          tiers: [
            {goal:1,title:'First milestone'},
            {goal:2,title:'Second milestone'}
          ]
        },
        {
          id: 'secondAchievement', progress: stats => stats.testProgress,
          tiers: [{goal:2,title:'Another achievement'}]
        }
      );
      commitLedger(() => { progress = 2; level = 2; });
      commitLedger(() => { level = 3; });
      commitLedger(() => { progress = 3; level = 4; }, {notifyProgress:false});
      timers.forEach(callback => callback());
      return {chimes, notices, importTimers:timers.length};
    } finally {
      ACHIEVEMENTS.splice(0, ACHIEVEMENTS.length, ...achievements);
      calculateStats = calculate;
      syncDerivedState = synchronize;
      saveState = save;
      TravelLedger.restoreExpeditionPromotions = restorePromotions;
      AudioEngine.playChime = playChime;
      showProgressNotification = notify;
      setTimeout = timeout;
      onboarding = JSON.parse(savedOnboarding);
      AppState.viewOnly = savedViewOnly;
    }
  })()`, context);
  assert.deepEqual(Array.from(result.chimes), ['levelup', 'levelup']);
  assert.deepEqual(Array.from(result.notices[0].titles), [
    'First milestone', 'Second milestone', 'Another achievement'
  ]);
  assert.equal(result.notices[0].level, 2);
  assert.equal(result.notices[0].level3Unlocked, false);
  assert.deepEqual(Array.from(result.notices[1].titles), []);
  assert.equal(result.notices[1].level, 3);
  assert.equal(result.notices[1].level3Unlocked, true);
  assert.equal(result.notices.length, 2);
  assert.equal(result.importTimers, 2);
  assert.match(html, /commitLedger\(\(\) => applyPassport\(parsed\), \{\s*notifyProgress: false\s*\}\)/);
  assert.match(html, /id="achievementNotification" role="dialog" aria-modal="true"/);
  assert.match(html, /id="levelUpNotification"[^>]*fixed top-20 left-1\/2/);
  assert.match(html, /btnDismissAchievement'\)\.addEventListener\('click', dismissAchievementNotification\)/);
  assert.match(html, /btnDismissLevelUp'\)\.addEventListener\('click', hideLevelUpNotification\)/);
  assert.match(html, /event\.target === event\.currentTarget\) dismissAchievementNotification\(\)/);
  assert.match(html, /setTimeout\(hideLevelUpNotification, 8000\)/);
  assert.match(html, /\.level-up-banner > div \{ animation: levelUpFlash/);
});
check('achievement modal shows rounded artwork cards and level-up banner stays at top center', () => {
  const classList = (...initial) => {
    const values = new Set(initial);
    return {
      add(...tokens) { tokens.forEach(token => values.add(token)); },
      remove(...tokens) { tokens.forEach(token => values.delete(token)); },
      contains(token) { return values.has(token); },
      toggle(token, force) {
        if (force === undefined) {
          if (values.has(token)) values.delete(token);
          else values.add(token);
        } else if (force) values.add(token);
        else values.delete(token);
        return values.has(token);
      }
    };
  };
  const notificationElements = {
    achievementNotification: { classList: classList('hidden') },
    achievementNotificationTitle: { textContent: '' },
    btnDismissAchievement: { focus() {} },
    level3UnlockNotification: { classList: classList('hidden') },
    btnDismissLevel3Unlock: { focus() {} },
    achievementNotificationList: {
      children: [], replaceChildren() { this.children = []; },
      appendChild(child) { this.children.push(child); }
    },
    levelUpNotification: { classList: classList('opacity-0', 'pointer-events-none', '-translate-y-4') },
    levelUpMessage: { textContent: '' }
  };
  const originalGetElement = context.document.getElementById;
  const originalCreateElement = context.document.createElement;
  context.document.getElementById = id => notificationElements[id] || originalGetElement(id);
  context.document.createElement = tagName => ({
    tagName, textContent: '', className: '', children: [],
    appendChild(child) { this.children.push(child); }
  });
  try {
    vm.runInContext(`
      showProgressNotification([{title:'First Steps'},{title:'Anomaly Seeker'}], null, true);
    `, context);
    assert.equal(notificationElements.achievementNotificationTitle.textContent, 'Achievements Unlocked');
    const cards = notificationElements.achievementNotificationList.children;
    assert.equal(cards.length, 2);
    assert.ok(cards.every(card => card.className.includes('rounded-xl')));
    assert.equal(cards[0].children[0].src, './assets/achievements/first-steps.png');
    assert.ok(cards[0].children[0].className.includes('rounded-lg'));
    assert.equal(cards[0].children[1].textContent, 'First Steps');
    assert.equal(cards[1].children[0].src, './assets/achievements/anomaly-seeker.png');
    assert.equal(cards[1].children[1].textContent, 'Anomaly Seeker');
    assert.equal(notificationElements.achievementNotification.classList.contains('hidden'), false);
    assert.equal(notificationElements.level3UnlockNotification.classList.contains('hidden'), true);
    vm.runInContext('dismissAchievementNotification()', context);
    assert.equal(notificationElements.level3UnlockNotification.classList.contains('hidden'), false);
    assert.match(html, /id="level3UnlockNotification" role="dialog" aria-modal="true"/);
    assert.match(html, /Level 3: New Features Unlocked/);
    assert.match(html, /All three logging tools/);
    assert.match(html, /Active Quest HUD/);
    vm.runInContext('showProgressNotification([], 3)', context);
    assert.equal(notificationElements.levelUpMessage.textContent, 'You reached Level 3!');
    assert.equal(notificationElements.levelUpNotification.classList.contains('level-up-banner'), true);
    vm.runInContext('dismissLevel3UnlockNotification(); hideLevelUpNotification()', context);
    assert.equal(notificationElements.level3UnlockNotification.classList.contains('hidden'), true);
    assert.equal(notificationElements.levelUpNotification.classList.contains('opacity-0'), true);
  } finally {
    context.document.getElementById = originalGetElement;
    context.document.createElement = originalCreateElement;
  }
});
const achievementImages = vm.runInContext('Object.entries(ACHIEVEMENT_IMAGES)', context);
const unmetAchievementImage = vm.runInContext('UNMET_ACHIEVEMENT_IMAGE', context);
assert.equal(vm.runInContext("ACHIEVEMENT_IMAGES['Gaia Wanderer']", context), 'gaia-wanderer.png');
assert.equal(vm.runInContext("ACHIEVEMENT_IMAGES['How????']", context), 'how.png');
for (const [title, filename] of achievementImages) {
  const data = await readFile(new URL(`./assets/achievements/${filename}`, import.meta.url));
  assert.equal(data.subarray(1, 4).toString(), 'PNG', `${title} artwork exists and is PNG`);
}
const unmetAchievementData = await readFile(new URL(`./assets/achievements/${unmetAchievementImage}`, import.meta.url));
assert.equal(unmetAchievementData.subarray(1, 4).toString(), 'PNG', 'shared locked artwork exists and is PNG');
check('achievement artwork maps supplied badge images to tiers and has no emoji fallback', () => {
  assert.equal(achievementImages.length, 42);
  const tierTitles = new Set(vm.runInContext('ACHIEVEMENTS.flatMap(a=>a.tiers.map(t=>t.title))', context));
  const mappedTitles = new Set(achievementImages.map(([title]) => title));
  assert.deepEqual([...tierTitles].filter(title => !mappedTitles.has(title)), [], 'tiers without badge artwork');
  assert.deepEqual([...mappedTitles].filter(title => !tierTitles.has(title)), [], 'badge artwork without a tier');
  assert.equal(new Set(achievementImages.map(([, filename]) => filename)).size, achievementImages.length,
    'each achievement has its own artwork instead of a shared placeholder');
  for (const [title, filename] of achievementImages) {
    context.artworkTitle = title;
    const markup = vm.runInContext(`(()=>{
      const tier=ACHIEVEMENTS.flatMap(a=>a.tiers).find(t=>t.title===artworkTitle);
      return achievementIconMarkup(tier);
    })()`, context);
    assert.ok(markup.includes(`./assets/achievements/${filename}`), title);
    assert.ok(markup.includes('alt=""'), title);
  }
  assert.throws(() => vm.runInContext("achievementIconMarkup({title:'Unmapped test tier'})", context),
    /Missing achievement badge artwork/);
  delete context.artworkTitle;
});
check('unmet achievements use the shared supplied placeholder artwork', () => {
  assert.equal(unmetAchievementImage, 'unmet.png');
  const markup = vm.runInContext('achievementIconMarkup(ACHIEVEMENTS[0].tiers[0], true)', context);
  assert.ok(markup.includes('./assets/achievements/unmet.png'));
  assert.ok(markup.includes('alt=""'));
});
check('a grouped achievement uses its highest completed tier artwork instead of the next tier placeholder', () => {
  const container = element('achievementsContainer');
  try {
    vm.runInContext(`
      const originalAchievements = ACHIEVEMENTS.slice();
      try {
        ACHIEVEMENTS.splice(0, ACHIEVEMENTS.length, {
          id: 'groupedArtworkTest', title: 'Explorer Class', background: '#172554',
          progress: stats => stats.testProgress,
          tiers: [
            {goal:1,title:'First Steps',desc:'First milestone',rarity:'common'},
            {goal:5,title:'Trailblazer',desc:'Next milestone',rarity:'uncommon'}
          ]
        });
        renderAchievementsView({testProgress:3});
      } finally {
        ACHIEVEMENTS.splice(0, ACHIEVEMENTS.length, ...originalAchievements);
      }
    `, context);
    const card = container.innerHTML.match(/<details[^>]*data-achievement-class="groupedArtworkTest"[\s\S]*?<\/details>/)?.[0] || '';
    const summary = card.match(/<summary[\s\S]*?<\/summary>/)?.[0] || '';
    assert.ok(card);
    assert.ok(summary.includes('./assets/achievements/first-steps.png'));
    assert.ok(!summary.includes('./assets/achievements/unmet.png'));
    assert.ok(!summary.includes('./assets/achievements/trailblazer.png'));
  } finally {
    vm.runInContext('renderPassportView()', context);
  }
});
check('achievement page sorts rarity sections high to low and keeps unmet classes last', () => {
  vm.runInContext(`
    (() => {
      const originalAchievements = ACHIEVEMENTS.slice();
      try {
        ACHIEVEMENTS.splice(0, ACHIEVEMENTS.length,
          {id:'commonSortTest',title:'First Steps',background:'#172554',
            progress:()=>1,tiers:[{goal:1,title:'First Steps',desc:'',rarity:'common'}]},
          {id:'mythicSortTest',title:'Completionist Legend',background:'#172554',
            progress:()=>1,tiers:[{goal:1,title:'Completionist Legend',desc:'',rarity:'mythic'}]},
          {id:'unmetSortTest',title:'Anomaly Seeker',background:'#172554',
            progress:()=>0,tiers:[{goal:1,title:'Anomaly Seeker',desc:'',rarity:'rare'}]}
        );
        renderAchievementsView({});
      } finally {
        ACHIEVEMENTS.splice(0, ACHIEVEMENTS.length, ...originalAchievements);
      }
    })();
  `, context);
  const cards = element('achievementsContainer').innerHTML;
  const mythic = cards.indexOf('data-achievement-section="mythic"');
  const common = cards.indexOf('data-achievement-section="common"');
  const unmet = cards.indexOf('data-achievement-section="unmet"');
  assert.ok(mythic >= 0 && common > mythic && unmet > common);
  assert.ok(cards.includes('class="achievement-class w-full'));
  assert.ok(cards.includes('class="achievement-section-title cinzel text-sm font-bold uppercase tracking-wide" data-rarity="mythic" style="--rarity-color:#f0abfc;"'));
  assert.ok(cards.includes('class="achievement-section-title cinzel text-sm font-bold uppercase tracking-wide" data-rarity="common" style="--rarity-color:#cbd5e1;color:#cbd5e1"'));
  assert.ok(cards.includes('data-achievement-section="mythic"'));
  assert.ok(!cards.includes('role="tab"'));
  assert.ok(html.includes('.achievement-section-title[data-rarity="mythic"]'));
  assert.ok(html.includes('#achievementsContainer .achievement-icon'));
  assert.ok(html.includes('width: 5.5rem'));
  vm.runInContext('renderPassportView()', context);
});
check('every achievement milestone has valid difficulty rarity and distinct artwork', () => {
  assert.equal(vm.runInContext(`ACHIEVEMENTS.every(a=>
    !Object.hasOwn(a,'icon') && /^#[0-9a-f]{6}$/i.test(a.background) &&
    a.tiers.every(t=>ACHIEVEMENT_RARITIES[t.rarity] && ACHIEVEMENT_IMAGES[t.title]))`, context), true);
  const achievementStylesStart = html.indexOf('const ACHIEVEMENT_STYLES = {');
  const achievementStylesEnd = html.indexOf('const ACHIEVEMENT_CLASS_GROUPS', achievementStylesStart);
  assert.doesNotMatch(html.slice(achievementStylesStart, achievementStylesEnd), /\p{Extended_Pictographic}/u);
  const stateAchievements = vm.runInContext(`ACHIEVEMENTS.filter(a=>
    ['statehopper','semiCentennial','fiftyNifty'].includes(a.id)).map(a=>({
    id:a.id,title:a.title,goal:a.tiers[0].goal,desc:a.tiers[0].desc,rarity:a.tiers[0].rarity
  }))`, context);
  assert.deepEqual(JSON.parse(JSON.stringify(stateAchievements)), [
    { id: 'statehopper', title: 'Statehopper', goal: 10, desc: 'Claim 10 US states', rarity: 'uncommon' },
    { id: 'semiCentennial', title: 'Semi-Centennial', goal: 25, desc: 'Claim 25 US states', rarity: 'rare' },
    { id: 'fiftyNifty', title: 'Fifty-Nifty', goal: 50, desc: 'Claim all 50 US states', rarity: 'legendary' }
  ]);
  assert.equal(vm.runInContext("Object.hasOwn(ACHIEVEMENTS.find(a=>a.id==='earthSandwich'),'icon')", context), false);
  assert.equal(vm.runInContext("ACHIEVEMENTS.find(a=>a.id==='earthSandwich').background", context), '#172554');
  assert.equal(vm.runInContext("ACHIEVEMENTS.find(a=>a.id==='earthSandwich').tiers[0].rarity", context), 'mythic');
  assert.equal(vm.runInContext("ACHIEVEMENTS.find(a=>a.id==='nps').tiers[0].rarity", context), 'mythic');
  assert.equal(vm.runInContext("ACHIEVEMENTS.find(a=>a.id==='nps').tiers[0].desc", context),
    'Visit every non-international NPS catalog listing');
  assert.ok(html.includes('.achievement-icon[data-rarity="mythic"]'));
  assert.ok(html.includes('linear-gradient(135deg, #fb7185'));
  const cardStyles = vm.runInContext(`({
    common: achievementCardStyle({background:'#123456'},{rarity:'common'}),
    uncommon: achievementCardStyle({background:'#123456'},{rarity:'uncommon'}),
    rare: achievementCardStyle({background:'#123456'},{rarity:'rare'}),
    epic: achievementCardStyle({background:'#123456'},{rarity:'epic'}),
    legendary: achievementCardStyle({background:'#123456'},{rarity:'legendary'}),
    mythic: achievementCardStyle({background:'#123456'},{rarity:'mythic'})
  })`, context);
  assert.ok(cardStyles.common.includes('background:#123456;border-color:#cbd5e1;box-shadow:none'));
  assert.ok(cardStyles.uncommon.includes('background:#123456'));
  assert.ok(cardStyles.legendary.includes('background:#123456'));
  assert.ok(cardStyles.mythic.includes('linear-gradient(135deg,#7f1d4e,#713f12,#14532d,#164e63,#4c1d95)'));
  assert.ok(cardStyles.mythic.includes('linear-gradient(135deg,#fb7185,#fbbf24,#4ade80,#38bdf8,#c084fc)'));
  const glowSizes = ['uncommon', 'rare', 'epic', 'legendary', 'mythic'].map(rarity =>
    Number(cardStyles[rarity].match(/box-shadow:0 0 (\d+)px/)[1]));
  assert.deepEqual(glowSizes, [8, 14, 20, 28, 36]);
  assert.deepEqual(Array.from(vm.runInContext(
    "ACHIEVEMENT_CLASS_GROUPS.find(group=>group.id==='countryVisits').achievementIds", context
  )), ['international', 'countries', 'passportCollector', 'worldCitizen', 'halfCenturyEnvoy', 'centurionOfNations', 'worldAtlas']);
  assert.deepEqual(JSON.parse(vm.runInContext(`JSON.stringify(
    ['firstSteps','trailblazer','masterRanger','grandVoyager','americaTheBeautiful','nps']
      .map(id => ACHIEVEMENTS.find(achievement => achievement.id === id).background)
  )`, context)), ['#334155', '#064e3b', '#1e3a8a', '#4c1d95', '#422006', '#422006']);
  const classCardStyles = vm.runInContext(`Object.fromEntries(
    ACHIEVEMENT_CLASS_GROUPS.map(group => [group.id, group.achievementIds.map(id => {
      const achievement = ACHIEVEMENTS.find(item => item.id === id);
      return achievementCardStyle(achievement, achievement.tiers[0]);
    })])
  )`, context);
  for (const classId of ['parkVisits', 'biomeCoverage', 'stateVisits', 'countryVisits', 'waterfalls']) {
    assert.equal(new Set(classCardStyles[classId]).size, classCardStyles[classId].length,
      `${classId} achievements have individual backgrounds`);
  }
  assert.equal(vm.runInContext("ACHIEVEMENTS.find(a=>a.id==='worldAtlas').tiers[0].title", context), 'How????');
});
check('country and biome milestones unlock at exact thresholds with the requested rarities', () => {
  const groups = [
    { id: 'countryVisits', field: 'countriesCount', milestones: [
      ['international', 2, 'uncommon'], ['countries', 5, 'uncommon'],
      ['passportCollector', 10, 'rare'], ['worldCitizen', 25, 'epic'],
      ['halfCenturyEnvoy', 50, 'legendary'], ['centurionOfNations', 100, 'legendary'],
      ['worldAtlas', 200, 'mythic']
    ] },
    { id: 'biomeCoverage', field: 'biomesSet', milestones: [
      ['fieldNaturalist', 1, 'common'], ['juniorEcologist', 3, 'uncommon'],
      ['hemisphereEcologist', 7, 'rare'], ['biosphereScholar', 10, 'epic'],
      ['almostThere', 13, 'legendary'], ['gaiaWanderer', 14, 'mythic']
    ] }
  ];
  for (const group of groups) {
    assert.deepEqual(Array.from(vm.runInContext(
      `ACHIEVEMENT_CLASS_GROUPS.find(group => group.id === '${group.id}').achievementIds`, context
    )), group.milestones.map(([id]) => id));
    for (const [id, goal, rarity] of group.milestones) {
      for (const amount of [goal - 1, goal, goal + 1]) {
        const result = JSON.parse(vm.runInContext(`JSON.stringify((() => {
          const achievement = ACHIEVEMENTS.find(item => item.id === '${id}');
          const tier = achievement.tiers[0];
          const stats = { countriesCount: ${amount}, atlasCountriesCount: ${amount},
            atlasCountriesTotal: 200, biomesSet: new Set(Array.from({length:${amount}}, (_, i) => String(i))) };
          const target = typeof tier.goal === 'function' ? tier.goal(stats) : tier.goal;
          return { target, rarity: tier.rarity, completed: achievement.progress(stats) >= target };
        })())`, context));
        assert.deepEqual(result, { target: goal, rarity, completed: amount >= goal }, `${id} at ${amount}`);
      }
    }
  }
});
check('character badges include every earned milestone without duplication or stale awards', () => {
  const captured = [];
  const container = element('earnedAchievementBadges');
  const originalAppend = container.appendChild;
  const originalCreate = context.document.createElement;
  container.appendChild = badge => captured.push(badge);
  context.document.createElement = () => ({
    attributes: {}, dataset: {}, handlers: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, handler) { this.handlers[name] = handler; }
  });
  try {
    vm.runInContext('applyPassport(migratePassport({}));PARKS=[];coordinateIndexes=null;renderPassportView()', context);
    assert.equal(captured.length, 0);
    assert.ok(container.innerHTML.includes('earned achievement badges'));
    for (const [count, expected] of [
      [1, []],
      [2, [['waterfalls_1', 'common']]],
      [5, [['waterfalls_1', 'common']]],
      [10, [['waterfalls_1', 'common']]]
    ]) {
      captured.length = 0;
      context.badgeWaterfalls = count;
      vm.runInContext(`
        applyPassport(migratePassport({}));
        AppState.customPois=Array.from({length:badgeWaterfalls},(_,i)=>({
          ...customLocation,id:'badge_falls_'+i,category:'waterfall',status:'v',biomes:[]
        }));
        renderPassportView();
      `, context);
      const badges = captured.filter(badge => badge.attributes['data-achievement'].startsWith('waterfalls_'));
      assert.deepEqual(badges.map(badge => [
        badge.attributes['data-achievement'], badge.attributes['data-rarity']
      ]), expected);
      for (const badge of badges) {
        assert.ok(badge.attributes['aria-label'].includes('Chasing Waterfalls'));
        assert.equal(badge.attributes.title, badge.attributes['aria-label']);
        assert.ok(badge.innerHTML.includes('assets/achievements/chasing-waterfalls.png'));
      }
      assert.equal(captured.some(badge => badge.attributes['data-achievement'] === 'localLore'), false);
    }
    const waterfall = captured.find(badge => badge.attributes['data-achievement'] === 'waterfalls_1');
    waterfall.handlers.click();
    assert.equal(vm.runInContext('AppState.currentTab', context), 'passport');
    captured.length = 0;
    vm.runInContext("AppState.customPois.forEach(poi=>poi.status='w');renderPassportView()", context);
    assert.equal(captured.length, 0);
    vm.runInContext("AppState.homeBase={name:'Home',lat:0,lng:0,radiusKm:TravelLedger.homeRadiusKm};renderPassportView()", context);
    assert.ok(captured.some(badge => badge.attributes['data-achievement'] === 'zeroMeridian'));
  } finally {
    container.appendChild = originalAppend;
    context.document.createElement = originalCreate;
  }
});
check('state milestone badges are awarded independently at their own thresholds', () => {
  const captured = [];
  const container = element('earnedAchievementBadges');
  const originalAppend = container.appendChild;
  const originalCreate = context.document.createElement;
  container.appendChild = badge => captured.push(badge);
  context.document.createElement = () => ({
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener() {}
  });
  try {
    for (const [count, expected] of [
      [10, ['statehopper']],
      [25, ['statehopper', 'semiCentennial']],
      [50, ['statehopper', 'semiCentennial', 'fiftyNifty']]
    ]) {
      captured.length = 0;
      context.stateBadgeCount = count;
      vm.runInContext(`
        (() => {
          const savedAchievements = ACHIEVEMENTS.slice();
          const stateAchievements = ACHIEVEMENTS.filter(achievement =>
            ['statehopper', 'semiCentennial', 'fiftyNifty'].includes(achievement.id));
          ACHIEVEMENTS.splice(0, ACHIEVEMENTS.length, ...stateAchievements);
          renderEarnedAchievementBadges({statesCount:stateBadgeCount});
          ACHIEVEMENTS.splice(0, ACHIEVEMENTS.length, ...savedAchievements);
        })();
      `, context);
      assert.deepEqual(captured.map(badge => badge.attributes['data-achievement']), expected);
    }
  } finally {
    container.appendChild = originalAppend;
    context.document.createElement = originalCreate;
  }
});
check('achievement classes show rarity artwork and retain untouched milestones in Unmet', () => {
  vm.runInContext(`
    applyPassport(migratePassport({}));PARKS=[];coordinateIndexes=null;
    AppState.customPois=[{...customLocation,id:'poi_rarity_fall',category:'waterfall',status:'v'}];
    renderAchievementsView();
  `, context);
  const cards = element('achievementsContainer').innerHTML;
  assert.ok(cards.includes('assets/achievements/unmet.png'));
  assert.ok(cards.includes('data-rarity="common"'));
  assert.ok(cards.includes('data-rarity="uncommon"'));
  assert.ok(cards.includes('Chasing Waterfalls'));
  assert.match(cards, /class="achievement-rarity[^>]*>Uncommon<\/span>/);
  assert.ok(cards.includes('data-achievement-section="unmet"'));
  assert.ok(cards.includes('Southern Cross'));
  assert.ok(cards.includes('Zero Meridian'));
});
check('regional music achievements disclose partial prerequisites and award colored badges only on completion', () => {
  vm.runInContext(`
    applyPassport(migratePassport({}));PARKS=[];coordinateIndexes=null;map=null;
    renderPassportView();
  `, context);
  assert.ok(element('achievementsContainer').innerHTML.includes('data-achievement-class="countryRoads"'));
  assert.ok(element('achievementsContainer').innerHTML.includes('data-achievement-class="rockyMountainHigh"'));
  vm.runInContext(`
    AppState.regions={'s:West Virginia':'v'};
    AppState.counties={'08075':'v'};
    renderPassportView();
  `, context);
  assert.ok(element('achievementsContainer').innerHTML.includes('Country Roads, Take Me Home'));
  assert.ok(element('achievementsContainer').innerHTML.includes('value="1" max="2"'));
  assert.doesNotMatch(element('earnedAchievementBadges').innerHTML, /\p{Extended_Pictographic}/u);
  assert.ok(element('achievementsContainer').innerHTML.includes('data-achievement-class="rockyMountainHigh"'));
  vm.runInContext("AppState.pins.shen='v';AppState.counties['08065']='l';renderPassportView()", context);
  const badges = element('earnedAchievementBadges').innerHTML;
  assert.ok(badges.includes('assets/achievements/country-roads.png'));
  assert.ok(badges.includes('assets/achievements/rocky-mountain-high.png'));
  assert.doesNotMatch(badges, /\p{Extended_Pictographic}/u);
  assert.equal(vm.runInContext("ACHIEVEMENTS.find(a=>a.id==='countryRoads').tiers[0].rarity", context), 'rare');
  assert.equal(vm.runInContext("ACHIEVEMENTS.find(a=>a.id==='rockyMountainHigh').tiers[0].rarity", context), 'uncommon');
  vm.runInContext('saveState();applyPassport(migratePassport(JSON.parse(localStorage.getItem("cartovella_state"))));renderPassportView()', context);
  assert.equal(vm.runInContext('calculateStats().metadataProgress.countryRoads', context), 2);
  assert.equal(vm.runInContext('calculateStats().metadataProgress.rockyMountainHigh', context), 1);
});
check('ledger renders at most 50 cards and every real destination is reachable exactly once', () => {
  vm.runInContext('PARKS=[...realUnits,...realInternational];applyPassport(migratePassport({}));AppState.currentTab="bucketlist"', context);
  element('bucketSearch').value = '';
  element('bucketFilterType').value = 'all';
  element('bucketFilterStatus').value = 'all';
  vm.runInContext('renderBucketListView()', context);
  const found = new Set();
  const pageCount = Math.ceil((actualSnapshot.total + internationalParks.length) / 50);
  for (let page = 0; page < pageCount; page++) {
    assert.equal(element('bucketPageLabel').textContent, `Page ${page + 1} of ${pageCount}`);
    assert.equal(element('bucketPrevPage').disabled, page === 0);
    assert.equal(element('bucketNextPage').disabled, page === pageCount - 1);
    const ids = [...element('bucketListGrid').innerHTML.matchAll(/onclick="setPinStatus\('([^']+)', 'v'\)/g)].map(match => match[1]);
    assert.ok(ids.length > 0 && ids.length <= 50);
    for (const id of ids) {
      assert.ok(!found.has(id), `duplicate ${id}`);
      found.add(id);
    }
    if (page < pageCount - 1) element('bucketNextPage').handlers.click();
  }
  assert.equal(found.size, actualSnapshot.total + internationalParks.length);
  assert.equal(vm.runInContext('bucketPage', context), pageCount - 1);
  element('bucketPrevPage').handlers.click();
  assert.equal(vm.runInContext('bucketPage', context), pageCount - 2);
  assert.ok(html.includes('aria-label="Travel Ledger pages"'));
  assert.ok(!element('bucketListGrid').innerHTML.includes('rpg-panel'));
});
check('ledger filters reset the page, edits preserve it and shrinking results clamp it', () => {
  vm.runInContext('bucketPage=7;renderBucketListView()', context);
  element('bucketFilterType').value = 'nps-parks';
  element('bucketFilterType').handlers.change();
  assert.equal(vm.runInContext('bucketPage', context), 0);
  element('bucketNextPage').handlers.click();
  assert.equal(vm.runInContext('bucketPage', context), 1);
  vm.runInContext("AppState.pins.yell='v';renderBucketListView()", context);
  assert.equal(vm.runInContext('bucketPage', context), 1);
  element('bucketSearch').value = 'American Samoa';
  vm.runInContext('renderBucketListView()', context);
  assert.equal(vm.runInContext('bucketPage', context), 0);
  assert.ok(element('bucketListGrid').innerHTML.includes('National Park of American Samoa'));
  element('bucketSearch').value = '';
  element('bucketFilterType').value = 'all';
  element('bucketFilterStatus').value = 'w';
  vm.runInContext("AppState.pins=Object.fromEntries(PARKS.slice(0,51).map(p=>[p.id,'w']));renderBucketListView();bucketPage=1;renderBucketListView()", context);
  assert.equal(element('bucketPageLabel').textContent, 'Page 2 of 2');
  vm.runInContext("delete AppState.pins[PARKS[50].id];renderBucketListView()", context);
  assert.equal(element('bucketPageLabel').textContent, 'Page 1 of 1');
  vm.runInContext('AppState.pins={};renderBucketListView()', context);
  assert.ok(element('bucketListGrid').innerHTML.includes('No destination matches'));
  assert.equal(element('bucketPrevPage').disabled, true);
  assert.equal(element('bucketNextPage').disabled, true);
});
check('search debounces rapid input and does not rebuild a hidden ledger', () => {
  const originalSet = context.setTimeout;
  const originalClear = context.clearTimeout;
  const timers = new Map();
  let id = 0;
  context.setTimeout = (callback, delay) => { assert.equal(delay, 150); timers.set(++id, callback); return id; };
  context.clearTimeout = timer => timers.delete(timer);
  try {
    vm.runInContext('AppState.currentTab="bucketlist"', context);
    element('bucketFilterStatus').value = 'all';
    element('bucketSearch').value = '';
    vm.runInContext('renderBucketListView()', context);
    const before = element('bucketListGrid').innerHTML;
    element('bucketSearch').value = 'American';
    element('bucketSearch').handlers.input();
    assert.notEqual(element('bucketListGrid').innerHTML, before);
    element('bucketSearch').value = 'American Samoa';
    element('bucketSearch').handlers.input();
    assert.equal(timers.size, 1);
    assert.ok(element('bucketListGrid').innerHTML.includes('National Park of American Samoa'));
    assert.ok(!element('bucketListGrid').innerHTML.includes('Yellowstone'));
    vm.runInContext('AppState.currentTab="map"', context);
    const filtered = element('bucketListGrid').innerHTML;
    element('bucketSearch').value = 'Yellowstone';
    element('bucketSearch').handlers.input();
    assert.equal(element('bucketListGrid').innerHTML, filtered);
  } finally {
    context.setTimeout = originalSet;
    context.clearTimeout = originalClear;
    element('bucketSearch').value = '';
  }
});
check('statistics cache survives navigation but not travel edits, dataset reloads, imports or rollback', () => {
  vm.runInContext(`
    applyPassport(migratePassport({}));coordinateIndexes=null;
    PARKS=[{id:'cache',name:'Cache Park',lat:37,lng:-120,states:[],biomes:[]}];
    countyGeoJson=[];worldGeoJson=[];
    const cachedStats=calculateStats();
    AppState.currentTab='passport';AppState.mode='classic';
  `, context);
  assert.equal(vm.runInContext('calculateStats()===cachedStats', context), true);
  vm.runInContext("AppState.pins.cache='v'", context);
  assert.equal(vm.runInContext('calculateStats()===cachedStats', context), false);
  assert.equal(vm.runInContext('calculateStats().visitedParks.length', context), 1);
  vm.runInContext('const visitedStats=calculateStats();PARKS=[...PARKS]', context);
  assert.equal(vm.runInContext('calculateStats()===visitedStats', context), false);
  vm.runInContext('applyPassport(migratePassport({}))', context);
  assert.equal(vm.runInContext('calculateStats().visitedParks.length', context), 0);
  assert.throws(() => vm.runInContext(`
    commitLedger(()=>{AppState.pins.cache='v';calculateStats();throw new Error('Cache rollback');})
  `, context), /Cache rollback/);
  assert.equal(vm.runInContext('calculateStats().visitedParks.length', context), 0);
});
check('coordinate lookups and derived fog counties reuse geography until its dataset changes', () => {
  const original = context.CoordinateLookups;
  let politicalCalls = 0;
  let biomeCalls = 0;
  context.CoordinateLookups = {
    ...original,
    politicalRegion() { politicalCalls++; return { countries: ['United States of America'], states: ['Colorado'], counties: [{ id: '08031' }] }; },
    biomeRegion() { biomeCalls++; return { biomes: ['5'] }; }
  };
  try {
    vm.runInContext(`
      applyPassport(migratePassport({}));PARKS=[];
      coordinateIndexes={ecoregions:[],mangroves:[]};
      AppState.homeBase={lat:39.7,lng:-105,radiusKm:TravelLedger.homeRadiusKm,countyId:'08031'};
      cachedPoliticalAt(39.7,-105);cachedPoliticalAt(39.7,-105);
      cachedBiomeAt(39.7,-105);cachedBiomeAt(39.7,-105);
      const initialCounties=loggedCountyStatuses(false);
    `, context);
    assert.equal(politicalCalls, 1);
    assert.equal(biomeCalls, 1);
    assert.equal(vm.runInContext('loggedCountyStatuses(false)===initialCounties', context), true);
    vm.runInContext("AppState.counties['08031']='v'", context);
    assert.equal(vm.runInContext('loggedCountyStatuses(false)===initialCounties', context), true);
    vm.runInContext("AppState.routes=[[[39,-105],[40,-105]]]", context);
    assert.equal(vm.runInContext('loggedCountyStatuses(false)["08031"]', context), 'l');
    vm.runInContext(`
      coordinateIndexes={ecoregions:[],mangroves:[]};
      cachedPoliticalAt(39.7,-105);cachedBiomeAt(39.7,-105);
      loggedCountyStatuses(false);
    `, context);
    assert.equal(politicalCalls, 2);
    assert.equal(biomeCalls, 2);
    vm.runInContext('coordinateIndexes=null;AppState.routes=[]', context);
    assert.equal(vm.runInContext('loggedCountyStatuses(false)["08031"]', context), undefined);
  } finally {
    context.CoordinateLookups = original;
    vm.runInContext('coordinateIndexes=null', context);
  }
});
check('hidden map work is deferred and move events coalesce to one fog redraw per frame', () => {
  const originalRaf = context.requestAnimationFrame;
  let frames = 0;
  let callback;
  context.requestAnimationFrame = frame => { frames++; callback = frame; return frames; };
  try {
    vm.runInContext(`
      AppState.currentTab='bucketlist';AppState.mode='classic';fogDrawFrame=null;
      map={getSize(){throw new Error('Hidden resize');},removeLayer(){throw new Error('Hidden markers');}};
      countyGeoJson=[{id:'08031'}];leafletMarkers={old:{}};
    `, context);
    context.fogOperations.length = 0;
    vm.runInContext('renderParkMarkers();renderCountyHitboxes();resizeFogCanvas();drawFogOfWar();scheduleFogDraw()', context);
    assert.equal(context.fogOperations.length, 0);
    assert.equal(frames, 0);
    vm.runInContext("AppState.currentTab='map';AppState.mode='rpg';fogZoomAnimating=false;map=null;scheduleFogDraw();scheduleFogDraw();scheduleFogDraw()", context);
    assert.equal(frames, 1);
    callback();
    assert.equal(vm.runInContext('fogDrawFrame', context), null);
    vm.runInContext('scheduleFogDraw()', context);
    assert.equal(frames, 2);
    vm.runInContext("AppState.currentTab='bucketlist'", context);
    callback();
    assert.equal(context.fogOperations.length, 0);
  } finally {
    context.requestAnimationFrame = originalRaf;
    vm.runInContext('fogDrawFrame=null;map=null;leafletMarkers={};', context);
  }
});
check('fog canvas pans with its Leaflet pane instead of a separate CSS transform', () => {
  assert.ok(html.includes("map.on('moveend', () => {"));
  assert.ok(!html.includes('function panFogCanvas('));
  assert.ok(!html.includes("map.on('move', panFogCanvas)"));
  assert.ok(!html.includes("window.addEventListener('resize'"));
});
check('fog tiles render the viewport first, fill overscan when idle, survive pans and drop on data changes', () => {
  const saved = { raf: context.requestAnimationFrame, ric: context.requestIdleCallback, off: context.OffscreenCanvas };
  let tilesMade = 0, frame = null, idle = null, panX = 0;
  const main = [];
  const noopCtx = () => new Proxy({}, { get: (t, k) => k in t ? t[k] : () => {} });
  const point = (x, y) => ({ x, y, round() { return this; }, subtract(o) { return point(x - o.x, y - o.y); } });
  context.requestAnimationFrame = callback => { frame = callback; return 1; };
  context.requestIdleCallback = callback => { idle = callback; return 1; };
  context.OffscreenCanvas = class { constructor(w, h) { tilesMade++; this.width = w; this.height = h; } getContext() { return noopCtx(); } };
  context.tileMap = {
    options: { crs: { scale: z => 256 * 2 ** z } }, getZoom: () => 6, getSize: () => point(600, 400),
    project: ([lat, lng]) => point(lng * 10 + 5000, -lat * 10 + 5000),
    latLngToContainerPoint: ([lat, lng]) => point(lng * 10 + 200 - panX, -lat * 10 + 200),
    containerPointToLatLng: () => ({ lat: 0, lng: 0 })
  };
  const mainCtx = new Proxy({}, { get: (t, k) => k in t ? t[k] : (...args) => main.push([k, ...args]),
    set: (t, k, v) => { t[k] = v; return true; } });
  context.tileCtx = mainCtx;
  try {
    vm.runInContext(`
      globalThis.tileSaved={map,fogCtx,fogPadding,PARKS,worldGeoJson,state:Object.fromEntries(['currentTab','mode','homeBase','expeditions','routes','clearedPolygons','counties','customLocations'].map(k=>[k,AppState[k]])),w:fogCanvas.width,h:fogCanvas.height};
      tileSaved.prepareFogScene=prepareFogScene;tileSaved.sceneCalls=0;
      prepareFogScene=()=>{tileSaved.sceneCalls++;return tileSaved.prepareFogScene();};
      AppState.currentTab='map';AppState.mode='rpg';AppState.homeBase=null;AppState.expeditions=[];AppState.routes=[];
      AppState.clearedPolygons=[];AppState.counties={};AppState.customLocations=[];
      PARKS=[];worldGeoJson=null;fogZoomAnimating=false;fogDrawFrame=null;homeAuraPulseStarted=null;discoveryPulses.clear();
      map=tileMap;fogCtx=tileCtx;fogPadding={x:600,y:400};fogCanvas.width=1800;fogCanvas.height=1200;
      drawFogOfWar();
    `, context);
    assert.equal(tilesMade, 0, 'data changes coalesce into the next frame');
    frame();
    assert.equal(tilesMade, 4, 'only the four tiles under the viewport render synchronously');
    assert.equal(vm.runInContext('tileSaved.sceneCalls',context),1,'all viewport tiles share one derived scene');
    assert.equal(main.filter(op => op[0] === 'drawImage').length, 4);
    assert.equal(main.filter(op => op[0] === 'fillRect').length, 8, 'overscan shows placeholder fog');
    vm.runInContext("AppState.currentTab='travel'",context);
    idle();
    assert.equal(tilesMade,4,'hidden pages pause queued fog work');
    vm.runInContext("AppState.currentTab='map';showFog()",context);
    idle();
    assert.equal(tilesMade, 12);
    assert.equal(vm.runInContext('tileSaved.sceneCalls',context),1,'idle overscan also reuses the scene');
    assert.equal(main.filter(op => op[0] === 'drawImage').length, 12);
    panX = 512;
    main.length = 0;
    vm.runInContext('showFog()', context);
    assert.equal(tilesMade, 12, 'panning reuses cached tiles');
    assert.equal(main.filter(op => op[0] === 'drawImage').length, 9);
    main.length = 0;
    vm.runInContext('showFog()', context);
    assert.equal(main.length, 0, 'an unchanged view (e.g. moveend right after zoomend) does not recomposite');
    vm.runInContext('fogCanvas.getContext=()=>tileCtx', context);
    panX = 1024;
    main.length = 0;
    vm.runInContext('showFog()', context);
    const seed = main.findIndex(op => op[0] === 'setTransform' && op[5] === -512 && op[6] === 0);
    assert.ok(seed >= 0, 'the previous bitmap is shifted by the pan delta as the placeholder');
    assert.equal(main.filter(op => op[0] === 'fillRect').length, 1, 'no solid per-tile placeholder blocks');
    const draws = main.filter(op => op[0] === 'drawImage').length;
    assert.ok(draws > 1);
    assert.equal(main.filter(op => op[0] === 'clearRect').length, draws, 'each tile replaces (not blends over) the seed');
    assert.equal(main.findIndex(op => op[0] === 'drawImage'), seed + 2, 'seed is drawn before any tile');
    const madeBeforeIdle = tilesMade;
    idle();
    assert.ok(tilesMade > madeBeforeIdle, 'missing tiles still fill in during idle time');
    vm.runInContext('delete fogCanvas.getContext', context);
    const madeBeforeNoop = tilesMade;
    const versionBeforeNoop = vm.runInContext('fogTileVersion', context);
    vm.runInContext('drawFogOfWar()', context);
    frame();
    assert.equal(tilesMade - madeBeforeNoop, 0, 'an unchanged redraw reuses every rasterized tile');
    assert.equal(vm.runInContext('fogTileVersion', context), versionBeforeNoop);
    const madeBeforeChange = tilesMade;
    vm.runInContext("AppState.pins['fog-signature-change'] = 'v'; drawFogOfWar()", context);
    frame();
    assert.equal(tilesMade - madeBeforeChange, 4, 'a data change re-renders the visible tiles');
    assert.equal(vm.runInContext('tileSaved.sceneCalls',context),2,'data changes invalidate scene derivation');
  } finally {
    Object.assign(context, { requestAnimationFrame: saved.raf, requestIdleCallback: saved.ric, OffscreenCanvas: saved.off });
    if (!saved.off) delete context.OffscreenCanvas;
    if (!saved.ric) delete context.requestIdleCallback;
    vm.runInContext(`
      ({map,fogCtx,fogPadding,PARKS,worldGeoJson}=tileSaved);Object.assign(AppState,tileSaved.state);
      prepareFogScene=tileSaved.prepareFogScene;fogSceneCache=null;
      fogCanvas.width=tileSaved.w;fogCanvas.height=tileSaved.h;fogTiles.clear();fogTileQueue=[];fogTileIdle=null;
      fogComposite=null;fogDrawFrame=null;fogInputsSignature=null;delete globalThis.tileSaved;
    `, context);
  }
});
check('cleared counties are batched into one cached blurred fill reused across zooms', () => {
  const originalPath = context.Path2D;
  let paths = 0, fills = 0, projections = 0, zoom = 5;
  const point = (x, y) => ({ x, y, round() { return this; }, subtract(o) { return point(x - o.x, y - o.y); } });
  context.Path2D = class { constructor() { paths++; } moveTo() {} lineTo() {} closePath() {} };
  const scales = [];
  context.batchMap = { options: { crs: { scale: z => 256 * 2 ** z } }, getZoom: () => zoom,
    project: ([lat, lng]) => { projections++; return point(lng, lat); },
    latLngToContainerPoint: () => point(0, 0) };
  context.batchCtx = { save() {}, restore() {}, translate() {}, scale(x) { scales.push(x); },
    fill(path, rule) { fills++; assert.equal(rule, 'nonzero'); assert.equal(this.shadowBlur, 25); } };
  try {
    vm.runInContext(`map=batchMap;fogCtx=batchCtx;countyFogBatchCache=null;
      ['91001','91002','91003'].forEach((id,i)=>countyFeaturesById[id]={geometry:{type:'Polygon',
        coordinates:[[[i,0],[i+1,0],[i+1,1],[i,0]]]}});
      punchCountyFog(['91001','91002','91003']);`, context);
    assert.equal(fills, 1);
    assert.equal(paths, 1);
    const first = projections;
    vm.runInContext("punchCountyFog(['91001','91002','91003'])", context);
    assert.equal(fills, 2);
    assert.equal(paths, 1);
    assert.equal(projections, first + 1, 'only the origin is projected on a cached frame');
    zoom++;
    vm.runInContext("punchCountyFog(['91001','91002','91003'])", context);
    assert.equal(paths, 1, 'zoom changes rescale the zoom-0 path instead of re-projecting it');
    assert.equal(projections, first + 2);
    assert.deepEqual(scales.slice(-2), [32, 64]);
    vm.runInContext("punchCountyFog(['91001','91002'])", context);
    assert.equal(paths, 2, 'a different county set rebuilds the batch');
  } finally {
    context.Path2D = originalPath;
    vm.runInContext(`map=null;fogCtx=null;countyFogBatchCache=null;
      ['91001','91002','91003'].forEach(id=>delete countyFeaturesById[id])`, context);
  }
});
check('projected polygon paths are reused during pans, culled offscreen and rebuilt at a new zoom', () => {
  const originalPath = context.Path2D;
  let paths = 0;
  let projections = 0;
  let fills = 0;
  let zoom = 4;
  let panX = 0;
  const point = (x, y) => ({
    x, y, round() { return this; },
    subtract(other) { return point(this.x - other.x, this.y - other.y); }
  });
  check('detailed road paths reuse projected geometry during pans and rebuild only at a new zoom', () => {
    let projections=0,strokes=0,zoom=4,pan=0;
    const pathPoints = [];
    const point=(x,y)=>({x,y,round(){return this;},subtract(other){return point(x-other.x,y-other.y);}});
    context.roadMap={options:{crs:{scale:z=>256*2**z}},getZoom:()=>zoom,
      project([lat,lng]){projections++;return point(100000+lng,100000+lat);},latLngToContainerPoint:()=>point(pan,0)};
    context.roadCtx={
      save(){},restore(){},beginPath(){pathPoints.length=0;},
      moveTo(x,y){pathPoints.push([x,y]);},lineTo(x,y){pathPoints.push([x,y]);},
      stroke(){strokes++;}
    };
    try {
      vm.runInContext(`
        map=roadMap;fogCtx=roadCtx;fogPadding={x:100,y:100};fogCanvas.width=300;fogCanvas.height=300;
        const detailedRoad=Array.from({length:1000},(_,i)=>[i/100,i/100]);
        punchFogRoute(detailedRoad);
      `,context);
      assert.equal(strokes,1);
      assert.deepEqual(pathPoints[0], [0, 0]);
      assert.ok(pathPoints[pathPoints.length - 1].every(value => Math.abs(value - 9.99) < 1e-8));
      assert.ok(pathPoints.length < 150, 'dense geometry should be reduced to visible path detail');
      assert.ok(pathPoints.every(([x,y]) => Math.abs(x) < 10 && Math.abs(y) < 10));
      const first=projections;
      pan=10;
      vm.runInContext('punchFogRoute(detailedRoad)',context);
      assert.equal(projections,first+1);
      assert.equal(strokes,2);
      assert.deepEqual(pathPoints[0], [10, 0]);
      pan=10000;
      vm.runInContext('punchFogRoute(detailedRoad)',context);
      assert.equal(strokes,2);
      pan=0;zoom++;
      vm.runInContext('punchFogRoute(detailedRoad)',context);
      assert.ok(projections > first && projections < first + 1003,
        'zoom rebuild should project only simplified route vertices');
      assert.equal(strokes,3);
      const beforeWidthChange=projections;
      vm.runInContext('punchFogRoute(detailedRoad,160.934)',context);
      assert.equal(projections,beforeWidthChange+1,'changing width must reuse projected vertices');
      assert.ok(Math.abs(context.roadCtx.lineWidth-
        vm.runInContext('calculatePixelRadius(4.995,160.934)*2',context))<1e-10);
      assert.equal(context.roadCtx.strokeStyle,'rgba(0, 0, 0, 1)');
      vm.runInContext('punchFogRoute(detailedRoad)',context);
      assert.equal(projections,beforeWidthChange+2);
      assert.ok(Math.abs(context.roadCtx.lineWidth-
        vm.runInContext('calculatePixelRadius(4.995,20)*2',context))<1e-10);
      assert.equal(context.roadCtx.strokeStyle,'rgba(0, 0, 0, 0.95)');
    } finally {
      vm.runInContext('map=null;fogCtx=null',context);
    }
  });
  context.Path2D = class {
    constructor() { paths++; }
    moveTo() {}
    lineTo() {}
    closePath() {}
  };
  context.projectedMap = {
    getZoom: () => zoom,
    project([lat, lng]) { projections++; return point(lng, lat); },
    latLngToContainerPoint: () => point(panX, 0)
  };
  context.projectedCtx = { save() {}, restore() {}, translate() {}, fill(path, rule) { assert.equal(rule, 'evenodd'); fills++; } };
  try {
    vm.runInContext(`
      map=projectedMap;fogCtx=projectedCtx;fogPadding={x:100,y:100};fogCanvas.width=300;fogCanvas.height=300;
      const cachedGeometry={type:'Polygon',coordinates:[[[0,0],[10,0],[10,10],[0,0]],[[2,2],[3,2],[3,3],[2,2]]]};
      punchFogPolygon(cachedGeometry);
    `, context);
    assert.equal(paths, 1);
    assert.equal(fills, 1);
    const firstProjections = projections;
    panX = 10;
    vm.runInContext('punchFogPolygon(cachedGeometry)', context);
    assert.equal(paths, 1);
    assert.equal(projections, firstProjections + 1);
    assert.equal(fills, 2);
    panX = 10000;
    vm.runInContext('punchFogPolygon(cachedGeometry)', context);
    assert.equal(fills, 2);
    panX = 0;
    zoom++;
    vm.runInContext('punchFogPolygon(cachedGeometry)', context);
    assert.equal(paths, 2);
    assert.equal(fills, 3);
  } finally {
    context.Path2D = originalPath;
    vm.runInContext('map=null;fogCtx=null', context);
  }
});
check('expedition form uses reason text, optional dates and a day-trip shortcut without map picking or tag clutter', () => {
  assert.ok(!html.includes('id="btnPickExpeditionMap"'));
  assert.ok(!html.includes('id="expeditionMapPicker"'));
  assert.ok(!html.includes('id="expeditionPurposeTags"'));
  assert.ok(!html.includes('Overnight stays default'));
  assert.ok(!html.includes('Counties use representative centroid'));
  assert.ok(html.includes('id="expeditionReason"'));
  assert.ok(html.includes('id="expeditionDayTrip"'));
  assert.ok(!/id="expedition(?:Start|End)"[^>]*required/.test(html));
  assert.equal(travelLedger.transitTags.road,'Drive / Road Trip');
  vm.runInContext('AppState.viewOnly=false;openExpedition()',context);
  assert.equal(element('expeditionStart').value,'');
  assert.equal(element('expeditionEnd').value,'');
  element('expeditionDayTrip').checked=true;
  element('expeditionDayTrip').handlers.change();
  assert.match(element('expeditionStart').value,/^\d{4}-\d{2}-\d{2}$/);
  assert.equal(element('expeditionEnd').value,element('expeditionStart').value);
  assert.equal(element('expeditionEnd').disabled,true);
  element('expeditionStart').value='2026-08-10';
  element('expeditionStart').handlers.change();
  assert.equal(element('expeditionEnd').value,'2026-08-10');
  element('expeditionDayTrip').checked=false;
  element('expeditionDayTrip').handlers.change();
  assert.equal(element('expeditionEnd').disabled,false);
  vm.runInContext('closeExpedition()',context);
});
const originalPlaceFetch=context.fetch;
context.fetch=async url=>{
  assert.ok(url.startsWith('https://photon.komoot.io/api/?'));
  assert.equal(new URL(url).searchParams.get('q'),'San Diego International Airport');
  return {ok:true,json:async()=>({features:[{geometry:{type:'Point',coordinates:[-117.1933,32.7338]},properties:{name:'San Diego International Airport'}}]})};
};
vm.runInContext('openExpedition()',context);
element('expeditionSearch').value='SAN';
const elementCountBeforePlace=elements.size;
await vm.runInContext('searchExpeditionPlaces()',context);
check('city and airport searches show selectable validated coordinates without creating visits', () => {
  assert.equal(element('expeditionStatus').textContent,'Choose a place to add it.');
  const result=[...elements.values()].slice(elementCountBeforePlace).find(item=>item.textContent==='San Diego International Airport');
  assert.ok(result);
  assert.equal(vm.runInContext('expeditionDraft.length',context),0);
  result.handlers.click();
  assert.equal(element('expeditionSearch').value,'');
  assert.equal(element('expeditionSearchResults').innerHTML,'');
  assert.equal(vm.runInContext('expeditionDraft[0].kind',context),'place');
  assert.deepEqual(Array.from(vm.runInContext('expeditionDraft[0].coords',context)),[32.7338,-117.1933]);
  assert.equal(vm.runInContext('AppState.expeditions.length',context),0);
});
check('custom coordinate stops can be added with an optional name and join the route itinerary', () => {
  assert.match(html, /<details class="rounded-lg border border-slate-700 bg-slate-950\/40 p-3">\s*<summary[^>]*>Add custom coordinates<\/summary>/);
  assert.doesNotMatch(html, /id="expeditionCoordinate(?:Lat|Lng)"[^>]*required/);
  context.crypto = { randomUUID: () => 'manual-stop' };
  element('expeditionCoordinateName').value = 'Statue of Liberty';
  element('expeditionCoordinateLat').value = '40.6892';
  element('expeditionCoordinateLng').value = '-74.0445';
  element('btnAddExpeditionCoordinate').handlers.click();
  const named = vm.runInContext('expeditionDraft[1]', context);
  assert.equal(named.kind, 'place');
  assert.equal(named.id, 'coord_manual-stop');
  assert.equal(named.name, 'Statue of Liberty');
  assert.deepEqual(Array.from(named.coords), [40.6892, -74.0445]);
  element('expeditionCoordinateName').value = '';
  element('expeditionCoordinateLat').value = '0';
  element('expeditionCoordinateLng').value = '0';
  element('btnAddExpeditionCoordinate').handlers.click();
  const unnamed = vm.runInContext('expeditionDraft[2]', context);
  assert.equal(unnamed.name, 'Coordinates 0, 0');
  assert.deepEqual(Array.from(unnamed.coords), [0, 0]);
  assert.equal(vm.runInContext('expeditionPreparedLegs', context), null);
  vm.runInContext('expeditionDraft.splice(1);invalidateExpeditionRoutes();renderExpeditionStops()', context);
});
check('invalid or incomplete custom coordinates report an error without changing the itinerary', () => {
  const before = vm.runInContext('expeditionDraft.length', context);
  element('expeditionCoordinateLat').value = '91';
  element('expeditionCoordinateLng').value = '0';
  element('btnAddExpeditionCoordinate').handlers.click();
  assert.equal(vm.runInContext('expeditionDraft.length', context), before);
  assert.match(element('expeditionStatus').textContent, /latitude/i);
  element('expeditionCoordinateLat').value = '';
  element('expeditionCoordinateLng').value = '0';
  element('btnAddExpeditionCoordinate').handlers.click();
  assert.equal(vm.runInContext('expeditionDraft.length', context), before);
  assert.match(element('expeditionStatus').textContent, /both a latitude and longitude/i);
});
context.fetch=async()=>({ok:true,json:async()=>({features:[{geometry:{type:'Point',coordinates:[0,'bad']},properties:{name:'Invalid'}}]})});
element('expeditionSearch').value='Invalid';
await vm.runInContext('searchExpeditionPlaces()',context);
check('invalid online places are reported and never appended to the itinerary',()=>{
  assert.ok(element('expeditionStatus').textContent.includes('latitude'));
  assert.equal(vm.runInContext('expeditionDraft.length',context),1);
});
let completeSearch;
context.fetch=async()=>({ok:true,json:()=>new Promise(resolve=>{completeSearch=resolve;})});
const pendingSearch=vm.runInContext('searchExpeditionPlaces()',context);
await new Promise(resolve=>setImmediate(resolve));
element('expeditionSearch').value='';
element('expeditionSearch').handlers.input();
completeSearch({features:[{geometry:{type:'Point',coordinates:[-105,39]},properties:{name:'Stale city'}}]});
await pendingSearch;
check('changing a search discards stale online results rather than appending the wrong city',()=>{
  assert.equal(element('expeditionSearchResults').innerHTML,'');
  assert.equal(vm.runInContext('expeditionDraft.length',context),1);
});
context.fetch=originalPlaceFetch;
const originalExpeditionLookups=context.CoordinateLookups;
const originalPreviewL=context.L;
const originalPreviewTimeout=context.setTimeout;
let roadRequests=0;
const previewTooltipTexts=[];
const previewLines=[];
const previewLayer={addTo(){return this;},getBounds(){return {};},bindTooltip(text){previewTooltipTexts.push(text);return this;}};
context.L={
  ...context.L,map:()=>({removeLayer(){},invalidateSize(){},fitBounds(){},setView(){},remove(){}}),
  tileLayer:()=>previewLayer,featureGroup:()=>previewLayer,
  polyline:(coords,options)=>{previewLines.push({coords,options});return previewLayer;},
  circleMarker:()=>previewLayer
};
context.setTimeout=callback=>{callback();return 0;};
context.CoordinateLookups={
  ...coordinateLookups,
  politicalRegion:(lat,lng)=>({countries:['United States of America'],states:[lng < -110?'California':'Colorado'],
    counties:[{id:lng < -110?'06073':lng < -106?'08097':'08031'}]}),
  biomeRegion:()=>({biomes:['5']}),
  lookupElevation:async()=>({feet:6000}),
  lookupRoadRoute:async(from,to)=>{roadRequests++;return [[...from],[39.7,-105.5],[...to]];},
  routeCountyIds:()=>['08059']
};
context.uiMixedStops=[
  {kind:'place',id:'san',name:'SAN <airport>',coords:[32.7338,-117.1933],travelMode:'flight'},
  {kind:'place',id:'den',name:'DEN',coords:[39.8561,-104.6737],travelMode:'road'},
  {kind:'place',id:'aspen',name:'Aspen',coords:[39.1911,-106.8175],travelMode:'ferry'},
  {kind:'place',id:'return',name:'DEN return',coords:[39.8561,-104.6737],travelMode:'road'}
];
vm.runInContext(`
  applyPassport(migratePassport({counties:{'08001':'v'}}));map=null;PARKS=[];
  expeditionRouteCache.clear();
  coordinateIndexes={countries:[],states:[],counties:[],ecoregions:[]};
  countyGeoJson=[{id:'08001'},{id:'08059'},{id:'06073'},{id:'08031'},{id:'08097'}];
  openExpedition();expeditionDraft=uiMixedStops.map(stop=>({...stop,coords:[...stop.coords]}));invalidateExpeditionRoutes();
`,context);
element('expeditionDayTrip').checked=false;
element('expeditionName').value='Mixed itinerary';
element('expeditionReason').value='<friends> & photography';
element('expeditionStart').value='';
element('expeditionEnd').value='';
const beforePreview=vm.runInContext('JSON.stringify(passportPayload())',context);
await element('btnPreviewExpedition').handlers.click();
check('mixed-mode preview only routes driving legs; ferries are direct without intermediate counties or land fog',()=>{
  assert.equal(vm.runInContext('JSON.stringify(passportPayload())',context),beforePreview);
  assert.equal(roadRequests,1);
  assert.equal(vm.runInContext('expeditionPreparedLegs[0].routeCoords.length',context),0);
  assert.equal(vm.runInContext('expeditionPreparedLegs[0].countyIds.length',context),0);
  assert.equal(vm.runInContext('expeditionPreparedLegs[0].routeSource',context),'none');
  assert.equal(vm.runInContext('expeditionPreparedLegs[1].countyIds[0]',context),'08059');
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(expeditionPreparedLegs[2].routeCoords)',context)),
    context.uiMixedStops.slice(2,4).map(stop=>stop.coords));
  assert.equal(vm.runInContext('expeditionPreparedLegs[2].routeSource',context),'direct');
  assert.deepEqual(Array.from(vm.runInContext('expeditionPreparedLegs[2].countyIds',context)),[]);
  assert.equal(element('btnSaveExpedition').disabled,false);
  assert.ok(previewTooltipTexts.includes('Aspen'));
  assert.ok(previewTooltipTexts.includes('SAN &lt;airport&gt;'));
  assert.ok(previewLines.some(line=>line.options.color==='#38bdf8' && line.options.dashArray==='8, 8'));
  assert.ok(previewLines.some(line=>line.options.color==='#94a3b8' && line.options.dashArray==='8, 8'));
  assert.ok(previewLines.some(line=>line.options.color==='#020617' && line.options.weight===7));
  assert.ok(element('expeditionRouteSummary').textContent.includes('10 percentage points'));
  assert.ok(element('expeditionRouteSummary').textContent.includes('100 miles'));
  assert.ok(element('expeditionRouteSummary').textContent.includes('rail/walking clear no route fog'));
});
context.crypto.randomUUID=()=> 'mixed-ui';
await element('expeditionForm').handlers.submit({preventDefault(){}});
check('mixed-mode trips save with blank dates, endpoint and road county credit, reason text and editable history',()=>{
  assert.equal(vm.runInContext('AppState.expeditions.length',context),1,element('expeditionStatus').textContent);
  const saved=JSON.parse(vm.runInContext('JSON.stringify(AppState.expeditions[0])',context));
  assert.equal(saved.startDate,null);
  assert.equal(saved.endDate,null);
  assert.equal(saved.reason,'<friends> & photography');
  assert.deepEqual(saved.transitTags,['flight','road','ferry']);
  assert.equal(Object.hasOwn(saved,'purposeTags'),false);
  assert.deepEqual(Array.from(vm.runInContext('Object.keys(AppState.counties).sort()',context)),['06073','08001','08031','08059','08097']);
  assert.equal(vm.runInContext('TravelLedger.fogRoutes(AppState.expeditions[0]).length',context),1);
  vm.runInContext('renderExpeditionHistory()',context);
  assert.ok(element('travelLogFeed').innerHTML.includes('data-edit-expedition="exp_mixed-ui"'));
  assert.ok(element('travelLogFeed').innerHTML.includes('&lt;friends&gt; &amp; photography'));
  assert.ok(element('travelLogFeed').innerHTML.includes('Dates not specified'));
  assert.ok(!element('travelLogFeed').innerHTML.includes('overnight stay'));
});
vm.runInContext('openExpedition(AppState.expeditions[0].id)',context);
check('editing a saved trip restores leg modes, reason and route preview without calling routing again',()=>{
  assert.equal(element('expeditionTitle').textContent,'Edit Expedition');
  assert.equal(element('expeditionReason').value,'<friends> & photography');
  assert.equal(vm.runInContext('expeditionDraft[0].travelMode',context),'flight');
  assert.equal(vm.runInContext('expeditionDraft[1].travelMode',context),'road');
  assert.equal(element('btnSaveExpedition').disabled,false);
  assert.equal(roadRequests,1);
  assert.equal(vm.runInContext('expeditionPreparedLegs[2].routeSource',context),'direct');
  assert.equal(vm.runInContext('expeditionPreparedLegs[1].routeSource',context),'routed');
});
vm.runInContext('expeditionDraft[1].travelMode="flight";invalidateExpeditionRoutes()',context);
await element('expeditionForm').handlers.submit({preventDefault(){}});
check('itinerary changes require a fresh preview and cannot accidentally save outdated driving geometry',()=>{
  assert.equal(element('btnSaveExpedition').disabled,true);
  assert.ok(element('expeditionStatus').textContent.includes('Preview your routes'));
  assert.equal(vm.runInContext('AppState.expeditions[0].routeLegs[1].mode',context),'road');
});
await element('btnPreviewExpedition').handlers.click();
context.localStorage.setItem=()=>{throw new Error('Edit storage full');};
const beforeFailedEdit=vm.runInContext('JSON.stringify(passportPayload())',context);
await element('expeditionForm').handlers.submit({preventDefault(){}});
check('failed edits retain their draft and roll back route, county and promotion changes together',()=>{
  assert.equal(vm.runInContext('JSON.stringify(passportPayload())',context),beforeFailedEdit);
  assert.equal(vm.runInContext('expeditionDraft.length',context),4);
  assert.ok(element('expeditionStatus').textContent.includes('Edit storage full'));
});
context.localStorage.setItem=(key,value)=>{if(key==='cartovella_state')savedJson=value;};
await element('expeditionForm').handlers.submit({preventDefault(){}});
check('editing driving to flight removes driven-only county credit while preserving separate manual visits',()=>{
  assert.equal(vm.runInContext('AppState.expeditions.length',context),1);
  assert.equal(vm.runInContext('AppState.expeditions[0].routeLegs[1].mode',context),'flight');
  assert.equal(vm.runInContext('AppState.counties["08059"]',context),undefined);
  assert.equal(vm.runInContext('AppState.counties["08001"]',context),'v');
  assert.equal(vm.runInContext('AppState.counties["06073"]',context),'v');
  assert.equal(vm.runInContext('TravelLedger.fogRoutes(AppState.expeditions[0]).length',context),0);
});
vm.runInContext('AppState.viewOnly=true;renderExpeditionHistory()',context);
check('shared passports show expedition history but cannot open an editor or update records',()=>{
  assert.ok(!element('travelLogFeed').innerHTML.includes('data-edit-expedition'));
  assert.ok(!element('travelLogFeed').innerHTML.includes('data-delete-expedition'));
  assert.ok(!element('travelLogFeed').innerHTML.includes('data-confirm-delete-expedition'));
  assert.throws(()=>vm.runInContext('updateExpedition(AppState.expeditions[0])',context),/read-only/);
  vm.runInContext('openExpedition(AppState.expeditions[0].id)',context);
  assert.equal(vm.runInContext('expeditionEditingId',context),null);
});
vm.runInContext(`
  AppState.viewOnly=false;openExpedition();expeditionRouteCache.clear();
  expeditionDraft=uiMixedStops.map(stop=>({...stop,coords:[...stop.coords]}));invalidateExpeditionRoutes();
`,context);
context.CoordinateLookups.lookupRoadRoute=async()=>{throw new Error('Road routing HTTP 503');};
await element('btnPreviewExpedition').handlers.click();
check('road service failures keep the draft and never substitute a straight-line road or save a trip',()=>{
  assert.equal(vm.runInContext('expeditionPreparedLegs',context),null);
  assert.equal(element('btnSaveExpedition').disabled,true);
  assert.ok(element('expeditionStatus').textContent.includes('Road routing HTTP 503'));
  assert.equal(vm.runInContext('expeditionDraft.length',context),4);
  assert.equal(vm.runInContext('AppState.expeditions.length',context),1);
});
let unexpectedFerryRequests=0;
context.CoordinateLookups.lookupRoadRoute=async(from,to)=>{
  if (from[0]===39.1911) { unexpectedFerryRequests++; throw new Error('Ferry must not call the road router'); }
  return [[...from],[...to]];
};
await element('btnPreviewExpedition').handlers.click();
check('ferries bypass routing entirely even when the road service is available',()=>{
  assert.equal(unexpectedFerryRequests,0);
  assert.notEqual(vm.runInContext('expeditionPreparedLegs',context),null,element('expeditionStatus').textContent);
  const ferryLeg=vm.runInContext('expeditionPreparedLegs[2]',context);
  assert.equal(ferryLeg.routeSource,'direct');
  assert.equal(ferryLeg.routeCoords.length,2);
  assert.deepEqual(Array.from(ferryLeg.countyIds),[]);
  assert.ok(element('expeditionStatus').textContent.includes('direct approximation'));
  assert.ok(previewLines.some(line=>line.options.color==='#38bdf8' && line.options.dashArray==='8, 8'));
  assert.equal(vm.runInContext('TravelLedger.fogRoutes(draftExpedition(expeditionPreparedLegs)).length',context),1);
});
vm.runInContext(`
  expeditionDraft=uiMixedStops.map((stop,index)=>({...stop,coords:[...stop.coords],
    travelMode:['ferry','rail','foot'][index] || 'road'}));invalidateExpeditionRoutes();
`,context);
let directModeRoadRequests=0;
let directModeCountyRequests=0;
let walkingRequests=0;
context.CoordinateLookups.lookupRoadRoute=async()=>{directModeRoadRequests++;throw new Error('Direct modes must not route');};
context.CoordinateLookups.lookupWalkingRoute=async(from,to)=>{
  walkingRequests++;
  return [[...from],[(from[0]+to[0])/2,(from[1]+to[1])/2],[...to]];
};
context.CoordinateLookups.routeCountyIds=()=>{directModeCountyRequests++;throw new Error('Direct modes must not interpolate counties');};
await element('btnPreviewExpedition').handlers.click();
check('walking legs use pedestrian routes while ferries and rail remain direct without county credit',()=>{
  assert.equal(directModeRoadRequests,0);
  assert.equal(directModeCountyRequests,0);
  assert.equal(walkingRequests,1);
  const legs=JSON.parse(vm.runInContext('JSON.stringify(expeditionPreparedLegs)',context));
  assert.notEqual(legs,null,element('expeditionStatus').textContent);
  assert.deepEqual(legs.map(leg=>leg.mode),['ferry','rail','foot']);
  legs.slice(0,2).forEach((leg,index)=>{
    assert.equal(leg.routeSource,'direct');
    assert.deepEqual(leg.routeCoords,context.uiMixedStops.slice(index,index+2).map(stop=>stop.coords));
    assert.deepEqual(leg.countyIds,[]);
  });
  assert.equal(legs[2].routeSource,'routed');
  assert.equal(legs[2].routeCoords.length,3);
  assert.deepEqual(legs[2].countyIds,[]);
  assert.ok(previewLines.some(line => line.options.color === '#4ade80' && line.options.dashArray === null));
  assert.equal(vm.runInContext('TravelLedger.fogRoutes(draftExpedition(expeditionPreparedLegs)).length',context),0);
  assert.equal(travelLedger.transitTags.rail,'Rail / Train');
  assert.equal(travelLedger.transitIcons.rail,'🚆');
});
context.CoordinateLookups.lookupWalkingRoute=async()=>{walkingRequests++;return null;};
vm.runInContext('expeditionRouteCache.clear();invalidateExpeditionRoutes()',context);
await element('btnPreviewExpedition').handlers.click();
check('missing pedestrian routes fall back to dashed direct lines and disclose the approximation',()=>{
  assert.equal(walkingRequests,2);
  const legs=JSON.parse(vm.runInContext('JSON.stringify(expeditionPreparedLegs)',context));
  assert.equal(legs[2].routeSource,'direct');
  assert.deepEqual(legs[2].routeCoords,context.uiMixedStops.slice(2,4).map(stop=>stop.coords));
  assert.ok(element('expeditionStatus').textContent.includes('No walking route was found'));
  assert.ok(previewLines.some(line => line.options.color === '#4ade80' && line.options.dashArray === '8, 8'));
});
let importedRoadRequests=0;
let importedCountyRequests=0;
context.d3={geoContains:()=>true};
context.CoordinateLookups={
  ...originalExpeditionLookups,
  politicalRegion:()=>({countries:['United States'],states:['California'],counties:[{id:'06073',name:'San Diego County'}]}),
  biomeRegion:()=>({biomes:['5']}),
  lookupElevation:async()=>({feet:100}),
  lookupRoadRoute:async()=>{importedRoadRequests++;throw new Error('Imported tracks must bypass OSRM');},
  routeCountyIds:()=>{importedCountyRequests++;return ['08059'];}
};
context.crypto.randomUUID=()=> 'uploaded-ui';
vm.runInContext(`
  AppState.viewOnly=false;applyPassport(migratePassport({}));coordinateIndexes={counties:[],ecoregions:[]};
  openExpedition();
`,context);
element('expeditionName').value='Imported route';
const importedFileInput=element('expeditionFileInput');
importedFileInput.files=[{
  name:'uploaded.geojson',size:geoJsonTrack.length,
  text:async()=>JSON.stringify({type:'FeatureCollection',features:[{
    type:'Feature',properties:{},geometry:{type:'LineString',coordinates:[[-122,37,0],[-121.9,37,0],[-121,37,0]]}
  }]})
}];
await importedFileInput.handlers.change({target:importedFileInput});
check('imported track auto-creates labeled endpoint stops and previews without OSRM',()=>{
  assert.equal(importedRoadRequests,0);
  assert.equal(importedCountyRequests,1);
  assert.equal(vm.runInContext('expeditionDraft.length',context),2);
  assert.ok(vm.runInContext('expeditionDraft[0].name',context).includes('San Diego County'));
  assert.equal(vm.runInContext('expeditionPreparedLegs[0].routeSource',context),'uploaded');
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(expeditionPreparedLegs[0].routeCoords)',context)),geoJsonTrack);
  assert.ok(previewLines.some(line=>JSON.stringify(line.coords)===JSON.stringify(geoJsonTrack) &&
    line.options.dashArray===null));
  assert.equal(element('expeditionRouteFileStatus').textContent,'1 track added. 1 track matched to itinerary legs.');
});
await element('expeditionForm').handlers.submit({preventDefault(){}});
check('saving an uploaded road track persists its full geometry and awards route counties without OSRM',()=>{
  const saved=JSON.parse(vm.runInContext('JSON.stringify(AppState.expeditions[0])',context));
  assert.equal(saved.routeLegs[0].routeSource,'uploaded');
  assert.deepEqual(saved.routeLegs[0].routeCoords,geoJsonTrack);
  assert.deepEqual(saved.routeLegs[0].countyIds,['08059']);
  assert.deepEqual(JSON.parse(vm.runInContext(
    'JSON.stringify(TravelLedger.fogRoutes(AppState.expeditions[0]))',context)),[geoJsonTrack]);
  assert.equal(importedRoadRequests,0);
});
context.window.confirm=()=>true;
vm.runInContext('openExpedition()',context);
element('expeditionName').value='Imported itinerary';
importedFileInput.files=[{
  name:'itinerary.geojson',size:500,
  text:async()=>JSON.stringify({type:'FeatureCollection',features:[
    {type:'Feature',properties:{name:'Oakland'},geometry:{type:'Point',coordinates:[-122.27,37.8]}},
    {type:'Feature',properties:{name:'Sacramento'},geometry:{type:'Point',coordinates:[-121.49,38.58]}},
    {type:'Feature',properties:{name:'Reno'},geometry:{type:'Point',coordinates:[-119.81,39.53]}},
    {type:'Feature',properties:{name:'Salt Lake City'},geometry:{type:'Point',coordinates:[-111.89,40.76]}},
    {type:'Feature',properties:{name:'Denver'},geometry:{type:'Point',coordinates:[-104.99,39.74]}}
  ]})
}];
await importedFileInput.handlers.change({target:importedFileInput});
check('imported GeoJSON points populate an ordered editable itinerary with per-leg transit selectors',()=>{
  assert.equal(vm.runInContext('expeditionDraft.length',context),5);
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(expeditionDraft.map(stop=>stop.name))',context)),
    ['Oakland','Sacramento','Reno','Salt Lake City','Denver']);
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(expeditionUploadedRoutes)',context)),[]);
  assert.equal(vm.runInContext('expeditionPreparedLegs',context),null);
  assert.equal(element('expeditionRouteFileStatus').textContent,
    '5 stops imported. Choose a transit type for each leg, then preview routes. 4 legs have no uploaded track; choose how to travel those gaps in Cartovella.');
  const rows=element('expeditionStops').children;
  assert.equal(rows.length,5);
  const selectors=rows.slice(0,-1).map(row=>row.children[1].children[0]);
  assert.ok(selectors.every(select =>
    ['road','foot','ferry','flight','rail'].every(mode =>
      select.children.some(option=>option.value===mode))));
  ['road','foot','ferry','flight'].forEach((mode,index)=>{
    selectors[index].value=mode;
    selectors[index].handlers.change({target:{value:mode}});
  });
  assert.deepEqual(JSON.parse(vm.runInContext(
    'JSON.stringify(expeditionDraft.slice(0,-1).map(stop=>stop.travelMode))',context)),
  ['road','foot','ferry','flight']);
});
const previousImportedStops=vm.runInContext('JSON.stringify(expeditionDraft.map(stop=>stop.name))',context);
context.window.confirm=()=>false;
importedFileInput.files=[{
  name:'replacement.geojson',size:100,
  text:async()=>JSON.stringify({type:'Feature',properties:{name:'Replacement'},geometry:{type:'Point',coordinates:[0,0]}})
}];
await importedFileInput.handlers.change({target:importedFileInput});
check('declining replacement preserves the existing itinerary',()=>{
  assert.equal(vm.runInContext('JSON.stringify(expeditionDraft.map(stop=>stop.name))',context),previousImportedStops);
});
context.CoordinateLookups=originalExpeditionLookups;
context.L=originalPreviewL;
context.setTimeout=originalPreviewTimeout;
vm.runInContext('AppState.viewOnly=false;map=null;',context);
const scratchParks = nationalParksScratch.parks(catalog.normalizeParks(actualSnapshot.data));
const expectedScratchParkRecords = actualSnapshot.data.filter(park =>
  ['National Park', 'National Park & Preserve', 'National Parks'].includes(park.designation) ||
  ['npsa', 'redw'].includes(park.parkCode));
const expectedScratchParkCount = expectedScratchParkRecords.length +
  Number(expectedScratchParkRecords.some(park => park.parkCode === 'seki'));
check('America the Beautiful is legendary at 64 national parks and uses its supplied artwork', () => {
  const achievement = vm.runInContext("ACHIEVEMENTS.find(a => a.id === 'americaTheBeautiful')", context);
  assert.equal(achievement.tiers[0].goal, 64);
  assert.equal(achievement.tiers[0].rarity, 'legendary');
  assert.equal(achievement.tiers[0].desc, 'Visit all 64 US National Parks');
  const catalogLoaded = vm.runInContext('npsCatalogLoaded', context);
  try {
    vm.runInContext('npsCatalogLoaded = true', context);
    assert.equal(achievement.progress({ usNationalParksCount: 63, usParksCount: 400 }), 63);
    assert.equal(achievement.progress({ usNationalParksCount: 64 }), 64);
    vm.runInContext('npsCatalogLoaded = false', context);
    assert.equal(achievement.progress({ usNationalParksCount: 64 }), 0);
  } finally {
    vm.runInContext(`npsCatalogLoaded = ${catalogLoaded}`, context);
  }
  assert.match(vm.runInContext(`achievementIconMarkup(
    ACHIEVEMENTS.find(a => a.id === 'americaTheBeautiful').tiers[0])`, context),
  /america-the-beautiful\.png/);
});
check('dedicated scratch page includes current National Parks and excludes monuments or other NPS units', () => {
  assert.equal(scratchParks.length, expectedScratchParkCount);
  assert.equal(new Set(scratchParks.map(p => p.id)).size, expectedScratchParkCount);
  for (const park of expectedScratchParkRecords) {
    const ids = park.parkCode === 'seki' ? ['sequ', 'kica'] : [park.parkCode];
    for (const id of ids) assert.ok(scratchParks.some(scratchPark => scratchPark.id === id), `${park.parkCode} missing from scratch map`);
  }
  for (const id of ['npsa', 'redw', 'sequ', 'kica']) assert.ok(scratchParks.some(p => p.id === id));
  assert.ok(!scratchParks.some(p => p.id === 'seki' || p.designation === 'National Monument'));
  assert.ok(html.includes('id="btnScratchNationalParks"'));
  const page = html.slice(html.indexOf('id="scratchNationalParks"'), html.indexOf('<!-- VIEW 3'));
  assert.ok(page.includes('Unexplored → Visited → Wishlist → Transited → Lived → Unexplored'));
  assert.ok(page.includes('● Transited'));
  assert.ok(page.includes('● Lived'));
  assert.ok(page.includes('Wishlist'));
});
check('park regions count each park once and master only after every member is visited', () => {
  const state = { pins: {}, expeditions: [], nationalParkScratch: {} };
  let progress = nationalParksScratch.progress(scratchParks, state);
  assert.equal(progress.reduce((sum, r) => sum + r.total, 0), scratchParks.length);
  assert.ok(progress.every(r => r.total > 0 && r.tier === 'unstarted'));
  const northeast = scratchParks.filter(p => p.regionId === 'northeast');
  state.pins[northeast[0].ledgerId] = 'l';
  progress = nationalParksScratch.progress(scratchParks, state);
  assert.equal(progress.find(r => r.id === 'northeast').tier, 'progress');
  assert.equal(progress.find(r => r.id === 'northeast').visited, 1);
  northeast.forEach(p => { state.pins[p.ledgerId] = 'v'; });
  progress = nationalParksScratch.progress(scratchParks, state);
  assert.equal(progress.find(r => r.id === 'northeast').tier, 'mastered');
  assert.equal(scratchParks.find(p => p.id === 'yell').regionId, 'intermountain');
  assert.equal(scratchParks.find(p => p.id === 'cuva').regionId, 'midwest');
});
check('park scratch statuses preserve all four tiers', () => {
  const park = scratchParks.find(p => p.id === 'yell');
  for (const [ledger, expected] of [['l', 'l'], ['v', 'v'], ['w', 'w'], ['t', 't']]) {
    assert.equal(nationalParksScratch.status(park, { pins: { yell: ledger }, expeditions: [] }), expected);
  }
});
context.scratchRealParks = catalog.normalizeParks(actualSnapshot.data);
context.scratchParkEntries = scratchParks;
vm.runInContext(`
  PARKS=scratchRealParks;coordinateIndexes=null;AppState.currentTab='map';
  renderNationalParksScratch=()=>{};
  applyPassport(migratePassport({}));AppState.viewOnly=false;
`, context);
check('park clicks cycle through every status and override a logged visit without editing its expedition', () => {
  vm.runInContext("applyPassport(migratePassport({}));AppState.expeditions=[{...testExpedition,id:'park-status-trip',parkIds:['yell']}];syncDerivedState()", context);
  for (const expected of ['w', 't', 'l', 'un', 'v']) {
    vm.runInContext('cycleNationalPark(scratchParkEntries.find(p=>p.id==="yell"))', context);
    assert.equal(vm.runInContext('NationalParksScratch.status(scratchParkEntries.find(p=>p.id==="yell"),AppState)', context), expected);
    assert.equal(JSON.parse(savedJson).statusOverrides.pins.yell, expected);
    assert.equal(JSON.parse(savedJson).expeditions[0].parkIds[0], 'yell');
  }
  vm.runInContext('AppState.expeditions=[]', context);
});
check('Sequoia and Kings Canyon inherit legacy visits but can be tracked independently', () => {
  vm.runInContext('applyPassport(migratePassport({pins:{seki:"v"}}));cycleNationalPark(scratchParkEntries.find(p=>p.id==="sequ"))', context);
  assert.equal(vm.runInContext('AppState.nationalParkScratch.sequ', context), 'w');
  assert.equal(vm.runInContext('AppState.nationalParkScratch.kica', context), 'v');
  assert.equal(vm.runInContext('AppState.pins.seki', context), 'v');
  const saved = JSON.parse(savedJson);
  assert.deepEqual(travelLedger.migrateState(saved, coordinateLookups, catalog).nationalParkScratch, { sequ: 'w', kica: 'v' });
});
check('read-only parks stay unchanged while map choices can override lived and expedition-derived status', () => {
  vm.runInContext('AppState.viewOnly=true;cycleNationalPark(scratchParkEntries.find(p=>p.id==="sequ"))', context);
  assert.equal(vm.runInContext('AppState.nationalParkScratch.sequ', context), 'w');
  vm.runInContext('AppState.viewOnly=false;applyPassport(migratePassport({pins:{yell:"l"}}));cycleNationalPark(scratchParkEntries.find(p=>p.id==="yell"))', context);
  assert.equal(vm.runInContext('AppState.pins.yell || "un"', context), 'un');
  vm.runInContext('applyPassport(migratePassport({}));AppState.expeditions=[{...testExpedition,parkIds:["yell"]}];syncDerivedState();cycleNationalPark(scratchParkEntries.find(p=>p.id==="yell"))', context);
  assert.equal(vm.runInContext('AppState.pins.yell', context), 'w');
  assert.equal(vm.runInContext('AppState.expeditions[0].parkIds[0]', context), 'yell');
});
check('failed park scratch persistence rolls back split records and all promoted statuses', () => {
  vm.runInContext('applyPassport(migratePassport({pins:{seki:"v"}}))', context);
  const before = vm.runInContext('JSON.stringify(passportPayload())', context);
  context.localStorage.setItem = () => { throw new Error('Storage full'); };
  vm.runInContext('cycleNationalPark(scratchParkEntries.find(p=>p.id==="sequ"))', context);
  assert.equal(vm.runInContext('JSON.stringify(passportPayload())', context), before);
  context.localStorage.setItem = (key, value) => { if (key === 'cartovella_state') savedJson = value; };
});
check('invalid split scratch imports are rejected rather than creating extra parks or tiers', () => {
  for (const value of [{ yell: 'v' }, { sequ: 'l' }, { kica: 't' }, []]) {
    assert.throws(() => travelLedger.migrateState({ nationalParkScratch: value }, coordinateLookups, catalog), /scratch records/);
  }
});
const autocompleteTimeout = context.setTimeout;
const autocompleteClearTimeout = context.clearTimeout;
const autocompleteFetch = context.fetch;
const autocompleteTimers = new Map();
let timerId = 0;
context.setTimeout = (callback, delay) => {
  const id = ++timerId;
  autocompleteTimers.set(id, { callback, delay });
  return id;
};
context.clearTimeout = id => autocompleteTimers.delete(id);
check('both place inputs debounce Photon by 300ms and cancel earlier keystrokes', () => {
  vm.runInContext('Object.keys(countyFeaturesById).forEach(id=>delete countyFeaturesById[id]);', context);
  element('cityInput').value = 'Den';
  element('cityInput').handlers.input();
  element('cityInput').value = 'Denver';
  element('cityInput').handlers.input();
  element('expeditionSearch').value = 'Asp';
  element('expeditionSearch').handlers.input();
  element('expeditionSearch').value = 'Aspen';
  element('expeditionSearch').handlers.input();
  const searchTimers = [...autocompleteTimers.values()].filter(timer => timer.delay === 300);
  assert.equal(searchTimers.length, 2);
});
check('Enter and Escape dismiss and invalidate suggestions without searching or submitting', () => {
  for (const id of ['cityInput', 'expeditionSearch']) {
    let blurred = false;
    element(id).blur = () => { blurred = true; };
    for (const key of ['Enter', 'Escape']) {
      let prevented = false, stopped = false;
      element(id).handlers.keydown({ key, preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
      assert.ok(prevented && stopped && blurred);
    }
  }
  assert.equal([...autocompleteTimers.values()].filter(timer => timer.delay === 300).length, 0);
  assert.ok(!html.includes('id="btnSearchExpeditionPlaces"'));
  assert.ok(!html.includes('id="btnSubmitCity"'));
});
check('local park selection also clears suggestions, input and the pending Photon timer', () => {
  vm.runInContext('AppState.viewOnly=false;expeditionPending=false;PARKS=scratchRealParks;', context);
  element('expeditionSearch').value = 'Yellowstone';
  element('expeditionSearch').handlers.input();
  const before = vm.runInContext('expeditionDraft.length', context);
  vm.runInContext('addExpeditionStop("park","yell")', context);
  assert.equal(vm.runInContext('expeditionDraft.length', context), before + 1, element('toastMsg').textContent);
  assert.equal(element('expeditionSearch').value, '');
  assert.equal(element('expeditionSearchResults').innerHTML, '');
  assert.equal([...autocompleteTimers.values()].filter(timer => timer.delay === 300).length, 0);
});
context.fetch = async () => ({ ok: true, json: async () => ({
  features: [{ geometry: { type: 'Point', coordinates: [-104.99, 39.74] },
    properties: { name: 'Denver', state: 'Colorado', country: 'United States' } }]
}) });
element('cityInput').value = 'Denver';
const beforeHomeSuggestions = elements.size;
await vm.runInContext('searchHometown()', context);
check('Citadel suggestion clicks select coordinates and immediately clear text and dropdown', () => {
  const result = [...elements.values()].slice(beforeHomeSuggestions).find(item =>
    item.textContent === 'Denver, Colorado, United States');
  assert.ok(result);
  context.homeSelection = null;
  vm.runInContext('setHometownCoordinates=(name,lat,lng)=>{homeSelection={name,lat,lng};}', context);
  result.handlers.click();
  assert.equal(context.homeSelection.name, 'Denver, Colorado, United States');
  assert.equal(context.homeSelection.lat, 39.74);
  assert.equal(element('cityInput').value, '');
  assert.equal(element('citySearchResults').innerHTML, '');
});
let resolveHomeSearch;
context.fetch = async () => ({ ok: true, json: () => new Promise(resolve => { resolveHomeSearch = resolve; }) });
element('cityInput').value = 'Old city';
const staleHome = vm.runInContext('searchHometown()', context);
await new Promise(resolve => setImmediate(resolve));
element('cityInput').handlers.keydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
resolveHomeSearch({ features: [{ geometry: { type: 'Point', coordinates: [1, 2] }, properties: { name: 'Old city' } }] });
await staleHome;
check('dismissed Citadel searches cannot reopen the dropdown from a late response', () => {
  assert.equal(element('citySearchResults').innerHTML, '');
  assert.equal(element('homeLookupStatus').textContent, '');
});
context.setTimeout = autocompleteTimeout;
context.clearTimeout = autocompleteClearTimeout;
context.fetch = autocompleteFetch;
check('stop grips support pointer dragging, cancellation and keyboard moves without stale routes or lost modes', () => {
  let captured = null, focused = 0;
  const handlers = {};
  const rows = Array.from({length:3},(_,index)=>({
    style:{},getBoundingClientRect:()=>({top:index*100,height:80}),
    querySelector:()=>({focus(){focused++;}})
  }));
  const handle = {
    setAttribute(){},addEventListener(name,handler){handlers[name]=handler;},
    setPointerCapture(id){captured=id;},hasPointerCapture(id){return captured===id;},
    releasePointerCapture(){captured=null;}
  };
  const form=element('expeditionForm');
  const oldBounds=form.getBoundingClientRect,oldScroll=form.scrollBy;
  form.getBoundingClientRect=()=>({top:0,bottom:600});
  form.scrollBy=()=>{};
  context.dragHandle=handle;context.dragRows=rows;context.dragList={children:rows};
  try {
    vm.runInContext(`
      globalThis.dragSaved={draft:expeditionDraft,pending:expeditionPending,readOnly:AppState.viewOnly,
        render:renderExpeditionStops,legs:expeditionPreparedLegs,key:expeditionPreparedKey};
      expeditionDraft=[
        {name:'A',travelMode:'flight',coords:[0,0]},
        {name:'B',travelMode:'road',coords:[1,1]},
        {name:'C',travelMode:'ferry',coords:[2,2]}];
      expeditionPending=false;AppState.viewOnly=false;
      renderExpeditionStops=()=>{};
      expeditionPreparedLegs=[{}];expeditionPreparedKey='prepared';
      wireExpeditionStopDrag(dragHandle,dragRows[0],dragList,0);
    `,context);
    const event=(y)=>({button:0,isPrimary:true,pointerId:7,clientY:y,preventDefault(){}});
    handlers.pointerdown(event(20));
    handlers.pointermove(event(260));
    assert.equal(rows[2].style.boxShadow,'0 3px 0 #fbbf24');
    handlers.pointerup(event(260));
    assert.equal(vm.runInContext('expeditionDraft.map(s=>s.name).join(",")',context),'B,C,A');
    assert.equal(vm.runInContext('expeditionDraft[2].travelMode',context),'flight');
    assert.equal(vm.runInContext('expeditionPreparedLegs',context),null);
    assert.equal(element('btnSaveExpedition').disabled,true);
    assert.equal(captured,null);
    assert.equal(focused,1);
    handlers.pointerdown(event(20));handlers.pointermove(event(260));handlers.pointercancel(event(260));
    assert.equal(vm.runInContext('expeditionDraft.map(s=>s.name).join(",")',context),'B,C,A');
    assert.equal(rows[0].style.transform,'');
    handlers.keydown({key:'ArrowDown',preventDefault(){}});
    assert.equal(vm.runInContext('expeditionDraft.map(s=>s.name).join(",")',context),'C,B,A');
    vm.runInContext('expeditionPending=true',context);
    handlers.pointerdown(event(20));
    assert.equal(captured,null);
    assert.equal(vm.runInContext('moveExpeditionStop(0,2)',context),false);
    vm.runInContext('expeditionPending=false;AppState.viewOnly=true',context);
    assert.equal(vm.runInContext('moveExpeditionStop(0,2)',context),false);
  } finally {
    vm.runInContext(`
      expeditionDraft=dragSaved.draft;expeditionPending=dragSaved.pending;AppState.viewOnly=dragSaved.readOnly;
      renderExpeditionStops=dragSaved.render;expeditionPreparedLegs=dragSaved.legs;expeditionPreparedKey=dragSaved.key;
      delete globalThis.dragSaved;
    `,context);
    form.getBoundingClientRect=oldBounds;form.scrollBy=oldScroll;
    delete context.dragHandle;delete context.dragRows;delete context.dragList;
  }
});
check('county search finds small counties by name, state and padded FIPS, with bounded accessible results', () => {
  const create=context.document.createElement;
  const buttons=[];
  context.document.createElement=tag=>{
    const node=create(tag);
    if(tag==='button') buttons.push(node);
    return node;
  };
  try {
    vm.runInContext(`
      globalThis.countySearchSaved={countyGeoJson,usaRegionGeoJson,state:{...AppState},
        feature:countyFeaturesById['51013']};
      AppState.scratchDataset='counties';AppState.viewOnly=false;AppState.counties={};
      countyGeoJson=[
        {id:51013,properties:{name:'Arlington'}},
        {id:1001,properties:{name:'Autauga'}}];
      usaRegionGeoJson=[{id:51,properties:{name:'Virginia'}},{id:1,properties:{name:'Alabama'}}];
      countyFeaturesById['51013']=countyGeoJson[0];
    `,context);
    for(const query of ['arlington','ARLINGTON Virginia','51013']) {
      context.countySearchQuery=query;
      assert.equal(vm.runInContext('scratchCountyMatches(countySearchQuery)[0].id',context),51013);
    }
    assert.equal(vm.runInContext('scratchCountyMatches("01001")[0].id',context),1001);
    assert.equal(vm.runInContext('scratchCountyMatches("Arlington Alabama").length',context),0);
    element('scratchCountySearch').value='Arlington';
    element('scratchCountySearch').handlers.input();
    assert.ok(buttons.at(-1).textContent.includes('Arlington, Virginia'));
    assert.equal(buttons.at(-1).disabled,false);
    vm.runInContext("AppState.counties={'51013':'v'};AppState.viewOnly=true;renderCountySearch()",context);
    assert.equal(buttons.at(-1).disabled,true);
    assert.ok(buttons.at(-1).textContent.includes('Visited'));
    vm.runInContext("countyGeoJson=Array.from({length:70},(_,i)=>({id:51000+i,properties:{name:'Small'}}))",context);
    element('scratchCountySearch').value='Virginia';
    const before=buttons.length;
    element('scratchCountySearch').handlers.input();
    assert.equal(buttons.length-before,50);
    assert.ok(element('scratchCountySearchStatus').textContent.includes('70 matching counties or districts'));
    element('scratchCountySearch').value='no match';
    element('scratchCountySearch').handlers.input();
    assert.ok(element('scratchCountySearchStatus').textContent.startsWith('No matching counties or districts'));
    vm.runInContext('countyGeoJson=null;renderCountySearch()',context);
    assert.ok(element('scratchCountySearchStatus').textContent.includes('unavailable'));
  } finally {
    context.document.createElement=create;
    vm.runInContext(`
      ({countyGeoJson,usaRegionGeoJson}=countySearchSaved);
      Object.assign(AppState,countySearchSaved.state);
      if(countySearchSaved.feature) countyFeaturesById['51013']=countySearchSaved.feature;
      else delete countyFeaturesById['51013'];
      delete globalThis.countySearchSaved;
    `,context);
    delete context.countySearchQuery;
  }
});
check('international County and District filter searches and cycles the selected country', () => {
  const district = {
    type: 'Feature', id: 'CAN:CD-ON',
    properties: { name: 'Ottawa Division', country: 'CAN' },
    geometry: { type: 'Polygon', coordinates: [[[-80.8,43.2],[-80.2,43.2],[-80.2,43.8],[-80.8,43.8],[-80.8,43.2]]] }
  };
  const province = {
    type: 'Feature', id: 'CAN:ONT',
    properties: { name: 'Ontario', country: 'Canada', isoA3: 'CAN', region: 'Ontario' },
    geometry: district.geometry
  };
  context.countryFilterDistrict = district;
  context.countryFilterProvince = province;
  context.countryFilterUsCounty = {
    type: 'Feature', id: '06001',
    properties: { name: 'Alameda County', country: 'United States of America' },
    geometry: district.geometry
  };
  vm.runInContext(`
    globalThis.countryFilterSaved = {
      countyGeoJson, internationalCountyGeoJson, worldSubdivisionGeoJson,
      feature: countyFeaturesById['CAN:CD-ON'], usCountyFeature: countyFeaturesById['06001'],
      state: { ...AppState },
      commitLedger, refreshTravelUI, showNotification,
      filterValue: document.getElementById('scratchCountyCountryFilter').value,
      filterHtml: document.getElementById('scratchCountyCountryFilter').innerHTML
    };
    countyGeoJson = [countryFilterUsCounty];
    internationalCountyGeoJson = [countryFilterDistrict];
    worldSubdivisionGeoJson = [countryFilterProvince];
    countyFeaturesById['CAN:CD-ON'] = countryFilterDistrict;
    countyFeaturesById['06001'] = countryFilterUsCounty;
    AppState.scratchDataset = 'counties';
    AppState.counties = {};
    AppState.viewOnly = false;
    AppState.statusOverrides = { pins: {}, regions: {}, counties: {}, nationalParks: {} };
    document.getElementById('scratchCountyCountryFilter').value = 'US';
    commitLedger = change => {
      change();
      AppState.counties['CAN:CD-ON'] = AppState.statusOverrides.counties['CAN:CD-ON'];
      AppState.counties['06001'] = AppState.statusOverrides.counties['06001'];
    };
    refreshTravelUI = () => {};
    showNotification = () => {};
    renderCountyCountryFilter();
  `, context);
  try {
    assert.ok(element('scratchCountyCountryFilter').innerHTML.includes('value="CAN">Canada'));
    assert.ok(element('scratchCountyCountryFilter').innerHTML.includes('All Worldwide Counties / Districts'));
    assert.equal(vm.runInContext('scratchCountyFeatures().length', context), 1);
    element('scratchCountyCountryFilter').value = 'CAN';
    assert.equal(vm.runInContext('scratchCountyFeatures().length', context), 1);
    assert.equal(vm.runInContext('scratchCountyMatches("Ottawa Division Canada")[0].id', context), 'CAN:CD-ON');
    vm.runInContext('cycleScratchStatus(scratchCountyMatches("Ottawa")[0])', context);
    assert.equal(vm.runInContext("AppState.statusOverrides.counties['CAN:CD-ON']", context), 'v');
    assert.equal(vm.runInContext("AppState.counties['CAN:CD-ON']", context), 'v');
    element('scratchCountyCountryFilter').value = 'INTL';
    assert.equal(vm.runInContext('scratchCountyFeatures().length', context), 2);
    assert.equal(vm.runInContext('scratchCountyMatches("Alameda County")[0].id', context), '06001');
    vm.runInContext('cycleScratchStatus(scratchCountyMatches("Alameda County")[0])', context);
    assert.equal(vm.runInContext("AppState.statusOverrides.counties['06001']", context), 'v');
    assert.equal(vm.runInContext("AppState.counties['06001']", context), 'v');
  } finally {
    vm.runInContext(`
      countyGeoJson = countryFilterSaved.countyGeoJson;
      internationalCountyGeoJson = countryFilterSaved.internationalCountyGeoJson;
      worldSubdivisionGeoJson = countryFilterSaved.worldSubdivisionGeoJson;
      if (countryFilterSaved.feature) countyFeaturesById['CAN:CD-ON'] = countryFilterSaved.feature;
      else delete countyFeaturesById['CAN:CD-ON'];
      if (countryFilterSaved.usCountyFeature) countyFeaturesById['06001'] = countryFilterSaved.usCountyFeature;
      else delete countyFeaturesById['06001'];
      Object.assign(AppState, countryFilterSaved.state);
      commitLedger = countryFilterSaved.commitLedger;
      refreshTravelUI = countryFilterSaved.refreshTravelUI;
      showNotification = countryFilterSaved.showNotification;
      document.getElementById('scratchCountyCountryFilter').value = countryFilterSaved.filterValue;
      document.getElementById('scratchCountyCountryFilter').innerHTML = countryFilterSaved.filterHtml;
      delete globalThis.countryFilterSaved;
`, context);
    delete context.countryFilterDistrict;
    delete context.countryFilterProvince;
  }
});
check('World States and Provinces render US states without county boundaries and cycle region status', () => {
  const previousD3 = context.d3;
  const searchValue = element('scratchCountySearch').value;
  const subdivisionId = 'CAN:ON-01';
  const subdivision = {
    type: 'Feature', id: subdivisionId,
    properties: { name: 'Ontario', country: 'Canada', isoA3: 'CAN', region: 'Ontario' },
    geometry: { type: 'Polygon', coordinates: [[[0,0],[10,0],[10,10],[0,10],[0,0]]] }
  };
  const usState = {
    type: 'Feature', id: '06', properties: { name: 'California' },
    geometry: { type: 'Polygon', coordinates: [[[-125,30],[-113,30],[-113,42],[-125,42],[-125,30]]] }
  };
  const usCounty = {
    type: 'Feature', id: 6001, properties: { name: 'Alameda County' },
    geometry: usState.geometry
  };
  const usCountyFeatures = [usCounty];
  const zoomIdentity = { toString: () => 'translate(0,0) scale(1)' };
  context.d3 = {
    ...d3Geo,
    select: () => scratchSelection(),
    geoPath: () => feature => {
      generatedScratchPaths.push(feature);
      return `scratch-path-${feature.id || 'mesh'}`;
    },
    zoom: () => {
      const behavior = () => {};
      behavior.extent = () => behavior;
      behavior.scaleExtent = value => { behavior.scale = value; return behavior; };
      behavior.translateExtent = () => behavior;
      behavior.on = () => behavior;
      behavior.transform = () => {};
      return behavior;
    },
    zoomIdentity
  };
  context.worldSubdivisionFeature = subdivision;
  context.usSubdivisionState = usState;
  context.worldSubdivisionUsCounty = usCounty;
  vm.runInContext(`
    globalThis.subdivisionScratchSaved = {
      worldSubdivisionGeoJson, usaGeoJson, countyFeature: countyFeaturesById['CAN:ON-01'],
      countyGeoJson, usCountyFeature: countyFeaturesById['06001'],
      state: { ...AppState }, zoom: worldSubdivisionZoom, zoomBehavior: worldSubdivisionZoomBehavior,
      renderedDataset: renderedScratchDataset, renderedCountyFeatures, projection: scratchProjection,
      mapHeight: scratchMapHeight, commitLedger, refreshTravelUI, showNotification
    };
    worldSubdivisionGeoJson = [worldSubdivisionFeature];
    usaGeoJson = [usSubdivisionState];
    countyGeoJson = [worldSubdivisionUsCounty];
    countyFeaturesById['CAN:ON-01'] = worldSubdivisionFeature;
    countyFeaturesById['06001'] = worldSubdivisionUsCounty;
    AppState.scratchDataset = 'counties';
    AppState.currentTab = 'scratch';
    AppState.viewOnly = false;
    AppState.regions = {};
    AppState.counties = {};
    AppState.statusOverrides = { pins: {}, regions: {}, counties: {}, nationalParks: {} };
    commitLedger = change => {
      change();
      Object.assign(AppState.regions, AppState.statusOverrides.regions);
      Object.assign(AppState.counties, AppState.statusOverrides.counties);
    };
    refreshTravelUI = () => {};
    showNotification = () => {};
`, context);
  try {
    scratchNodes.length = 0;
    generatedScratchPaths.length = 0;
    element('btnScratchWorldSubdivisions').handlers.click();
    assert.equal(vm.runInContext('AppState.scratchDataset', context), 'subdivisions');
    assert.equal(vm.runInContext('worldSubdivisionZoomBehavior.scale.join(",")', context), '1,12');
    assert.ok(generatedScratchPaths.includes(subdivision));
    assert.ok(generatedScratchPaths.includes(usState));
    assert.ok(usCountyFeatures.every(feature => !generatedScratchPaths.includes(feature)));
    assert.equal(vm.runInContext('scratchStatusKey(usaGeoJson[0])', context), 's:California');
    assert.equal(vm.runInContext("scratchStatusKey(worldSubdivisionGeoJson[0])", context), `s:${subdivisionId}`);
    assert.equal(element('scratchStatsLabel').textContent, '0 / 2 Visited/Lived · 0 Transited');
    element('scratchCountySearch').value = 'Ontario';
    assert.equal(vm.runInContext('scratchCountyMatches("Ontario")[0].id', context), subdivisionId);
    vm.runInContext('cycleScratchStatus(worldSubdivisionGeoJson[0])', context);
    assert.equal(vm.runInContext(`AppState.statusOverrides.regions['s:${subdivisionId}']`, context), 'v');
    assert.equal(vm.runInContext(`AppState.regions['s:${subdivisionId}']`, context), 'v');
    assert.equal(vm.runInContext('scratchCountyMatches("California")[0].id', context), usState.id);
    assert.equal(vm.runInContext('scratchCountyMatches("Alameda").length', context), 0);
    vm.runInContext('cycleScratchStatus(usaGeoJson[0])', context);
    assert.equal(vm.runInContext("AppState.statusOverrides.regions['s:California']", context), 'v');
    assert.equal(vm.runInContext("AppState.regions['s:California']", context), 'v');
  } finally {
    context.d3 = previousD3;
    element('scratchCountySearch').value = searchValue;
    vm.runInContext(`
      worldSubdivisionGeoJson = subdivisionScratchSaved.worldSubdivisionGeoJson;
      usaGeoJson = subdivisionScratchSaved.usaGeoJson;
      if (subdivisionScratchSaved.countyFeature) countyFeaturesById['CAN:ON-01'] = subdivisionScratchSaved.countyFeature;
      else delete countyFeaturesById['CAN:ON-01'];
      countyGeoJson = subdivisionScratchSaved.countyGeoJson;
      if (subdivisionScratchSaved.usCountyFeature) countyFeaturesById['06001'] = subdivisionScratchSaved.usCountyFeature;
      else delete countyFeaturesById['06001'];
      Object.assign(AppState, subdivisionScratchSaved.state);
      worldSubdivisionZoom = subdivisionScratchSaved.zoom;
      worldSubdivisionZoomBehavior = subdivisionScratchSaved.zoomBehavior;
      renderedScratchDataset = subdivisionScratchSaved.renderedDataset;
      renderedCountyFeatures = subdivisionScratchSaved.renderedCountyFeatures;
      scratchProjection = subdivisionScratchSaved.projection;
      scratchMapHeight = subdivisionScratchSaved.mapHeight;
      commitLedger = subdivisionScratchSaved.commitLedger;
      refreshTravelUI = subdivisionScratchSaved.refreshTravelUI;
      showNotification = subdivisionScratchSaved.showNotification;
      delete globalThis.subdivisionScratchSaved;
`, context);
    delete context.worldSubdivisionFeature;
    delete context.usSubdivisionState;
  }
});
check('passport export filenames include local date and time, not UTC', () => {
  context.localExportDate = {
    getFullYear:()=>2026,getMonth:()=>0,getDate:()=>1,
    getHours:()=>0,getMinutes:()=>4,getSeconds:()=>9,
    toISOString(){throw new Error('export filenames must not use UTC');}
  };
  const captured=[];
  context.capturePassportExport=(payload,filename)=>captured.push(filename);
  try {
    assert.equal(vm.runInContext('localExportTimestamp(localExportDate)',context),'2026-01-01_00-04-09');
    vm.runInContext(`
      globalThis.savedExportFunctions={downloadJsonFile,localExportTimestamp};
      downloadJsonFile=capturePassportExport;
      localExportTimestamp=()=>savedExportFunctions.localExportTimestamp(localExportDate);
    `,context);
    element('btnExport').handlers.click();
    element('btnStorageExport').handlers.click();
    assert.deepEqual(captured,[
      'cartovella_passport_2026-01-01_00-04-09.json',
      'cartovella_passport_2026-01-01_00-04-09.json'
    ]);
  } finally {
    vm.runInContext(`
      ({downloadJsonFile,localExportTimestamp}=savedExportFunctions);
      delete globalThis.savedExportFunctions;
    `,context);
    delete context.localExportDate;
    delete context.capturePassportExport;
  }
});
check('land fog unwraps dateline rings and closes Antarctica along the Mercator floor', () => {
  const lines=[];
  let previous=null;
  context.tearPath={
    moveTo(x,y){previous=[x,y];},
    lineTo(x,y){lines.push([previous,[x,y]]);previous=[x,y];},
    closePath(){}
  };
  context.tearMap={
    project:([lat,lng])=>({x:lng,y:lat}),
    getZoom:()=>4
  };
  try {
    vm.runInContext(`
      globalThis.tearSavedMap=map;map=tearMap;
      traceLandFogPolygon({type:'Polygon',coordinates:[
        [[170,10],[170,30],[-170,30],[-170,10],[170,10]],
        [[175,15],[-175,15],[-175,25],[175,25],[175,15]]
      ]},tearPath,4);
    `,context);
    assert.ok(lines.length>0);
    assert.ok(lines.every(([a,b])=>Math.abs(a[0]-b[0])<=180 ||
      (Math.abs(a[1])>85 && Math.abs(b[1])>85)),
      'an unwrapped polygon must never connect across the ocean at nonpolar latitudes');
    assert.ok(lines.some(([a,b])=>a[0]>180 || b[0]>180),'dateline points must unwrap beyond 180');
    lines.length=0;
    vm.runInContext(`
      traceLandFogPolygon({type:'MultiPolygon',coordinates:[
        [[[ -170,10],[-170,30],[170,30],[170,10],[-170,10]]]
      ]},tearPath,4);
    `,context);
    assert.ok(lines.every(([a,b])=>Math.abs(a[0]-b[0])<=180));
    assert.ok(lines.some(([a,b])=>a[0]<-180 || b[0]<-180),'western dateline polygons must unwrap below -180');
    lines.length=0;
    vm.runInContext(`
      traceLandFogPolygon({type:'Polygon',coordinates:[
        [[-180,-80],[-60,-75],[60,-75],[180,-80],[-180,-80]]
      ]},tearPath,4);
    `,context);
    assert.ok(lines.length>0);
    assert.ok(lines.flat(2).every(Number.isFinite),'polar projection must remain finite');
    assert.ok(lines.some(([a,b])=>Math.abs(a[0]-b[0])===360 &&
      a[1]===-85.05112878 && b[1]===-85.05112878),'Antarctic seam must follow the Mercator floor');
    assert.ok(lines.every(([a,b])=>Math.abs(a[0]-b[0])<=180 ||
      (Math.abs(a[1])>85 && Math.abs(b[1])>85)));
  } finally {
    vm.runInContext('map=tearSavedMap;delete globalThis.tearSavedMap',context);
    delete context.tearPath;delete context.tearMap;
  }
});
check('land stencil normalizes shells and holes so overlapping atlases do not cancel coverage', () => {
  const rings=[];
  context.windingTarget={
    moveTo(x,y){rings.push([[x,y]]);},
    lineTo(x,y){rings.at(-1).push([x,y]);},
    closePath(){}
  };
  context.windingMap={project:([lat,lng])=>({x:lng,y:lat})};
  const windingAt=(x,y)=>rings.reduce((sum,ring)=>{
    for(let i=0;i<ring.length;i++) {
      const a=ring[i],b=ring[(i+1)%ring.length];
      const side=(b[0]-a[0])*(y-a[1])-(x-a[0])*(b[1]-a[1]);
      if(a[1]<=y && b[1]>y && side>0) sum++;
      if(a[1]>y && b[1]<=y && side<0) sum--;
    }
    return sum;
  },0);
  try {
    vm.runInContext(`
      globalThis.windingSavedMap=map;map=windingMap;
      const windingShell=[[0,0],[0,10],[10,10],[10,0],[0,0]];
      const windingHole=[[2,2],[2,4],[4,4],[4,2],[2,2]];
      traceLandFogPolygon({type:'Polygon',coordinates:[windingShell,windingHole]},windingTarget,4);
      traceLandFogPolygon({type:'Polygon',coordinates:[
        [...windingShell].reverse(),[...windingHole].reverse()
      ]},windingTarget,4);
    `,context);
    assert.equal(rings.length,4);
    assert.equal(windingAt(1,1),2,'overlapping land must reinforce, not cancel');
    assert.equal(windingAt(3,3),0,'holes must retain opposite winding');
    assert.equal(windingAt(20,20),0,'ocean outside the land must remain empty');
  } finally {
    vm.runInContext('map=windingSavedMap;delete globalThis.windingSavedMap',context);
    delete context.windingTarget;delete context.windingMap;
  }
});
check('Global Route Map renders country and expedition paths and toggles independently of the travel log', () => {
  const previousD3 = context.d3;
  const classLists = new Map();
  for (const id of ['travelGlobalRoutesPanel', 'travelLogFeed', 'btnExportRoutesPng']) {
    const state = { hidden: true };
    const classList = {
      toggle(name, force) {
        if (name === 'hidden') state.hidden = force === undefined ? !state.hidden : force;
        return state.hidden;
      },
      contains(name) { return name === 'hidden' && state.hidden; }
    };
    classLists.set(id, { state, classList, original: element(id).classList });
    element(id).classList = classList;
  }
  const toggleAttributes = {};
  const toggle = element('btnToggleTravelRoutes');
  const originalSetAttribute = toggle.setAttribute;
  const originalPoliticalAt = context.cachedPoliticalAt;
  const originalCreateElementNS = context.document.createElementNS;
  const routeMapSvg = element('svgGlobalRoutesMap');
  const originalSvgCloneNode = routeMapSvg.cloneNode;
  routeMapSvg.cloneNode = () => ({ innerHTML: routeMapSvg.innerHTML });
  const routeScope = element('globalRoutesScope');
  const routeYear = element('globalRoutesYear');
  const atlasStyle = element('globalRoutesAtlasStyle');
  const colorMode = element('globalRoutesColorMode');
  const lineStyle = element('globalRoutesLineStyle');
  const showStops = element('globalRoutesShowStops');
  const showTitle = element('globalRoutesShowTitle');
  const showYearTitle = element('globalRoutesShowYearTitle');
  const showExplorerInfo = element('globalRoutesShowExplorerInfo');
  const customTitle = element('globalRoutesCustomTitle');
  const routeLegend = element('globalRoutesTransitLegend');
  const customTitleWrap = element('globalRoutesCustomTitleWrap');
  const yearTitleWrap = element('globalRoutesShowYearTitleWrap');
  const routeControlStates = [colorMode, lineStyle, showStops, showTitle, showYearTitle, showExplorerInfo, customTitle]
    .map(control => ({ control, value: control.value, checked: control.checked, disabled: control.disabled }));
  const routeClassStates = [routeLegend, customTitleWrap, yearTitleWrap]
    .map(control => ({ control, hidden: control.classList.contains('hidden') }));
  const domesticOption = element('globalRoutesDomesticOption');
  const continentOption = element('globalRoutesContinentOption');
  const flightInterpolations = [];
  const mapFitExtents = [];
  toggle.setAttribute = (name, value) => { toggleAttributes[name] = value; };
  const zoomIdentity = { toString: () => 'translate(0,0) scale(1)' };
  let albersUsaProjectionCalls = 0;
  context.d3 = {
    ...d3Geo,
    geoInterpolate: (...points) => {
      flightInterpolations.push(points);
      return d3Geo.geoInterpolate(...points);
    },
    geoAlbersUsa: () => {
      albersUsaProjectionCalls++;
      return d3Geo.geoAlbersUsa();
    },
    geoNaturalEarth1: () => {
      const projection = d3Geo.geoNaturalEarth1();
      const originalFitExtent = projection.fitExtent;
      projection.fitExtent = function (extent, object) {
        mapFitExtents.push(extent.map(point => [...point]));
        return originalFitExtent.call(projection, extent, object);
      };
      return projection;
    },
    select: () => ({
      call(callback, ...args) { callback(this, ...args); return this; },
      select: () => ({ attr() { return this; } })
    }),
    zoom: () => {
      const behavior = () => {};
      behavior.scaleExtent = () => behavior;
      behavior.on = () => behavior;
      behavior.transform = () => {};
      return behavior;
    },
    zoomIdentity,
    zoomTransform: () => zoomIdentity
  };
  vm.runInContext(`
    globalThis.routeMapTestSaved = {
      expeditions: AppState.expeditions, homeBase: AppState.homeBase, worldGeoJson,
      open: globalRoutesOpen, zoom: globalRoutesZoomBehavior, scope: globalRoutesScope,
      year: globalRoutesYear, atlasStyle: globalRoutesAtlasStyle,
      visibleExpeditions: globalRoutesVisibleExpeditions, politicalAt: cachedPoliticalAt
    };
    worldGeoJson = [
      { type: 'Feature', properties: { name: 'United States of America' },
        geometry: { type: 'Polygon', coordinates: [[[-125,24],[-125,49],[-66,49],[-66,24],[-125,24]]] } },
      { type: 'Feature', properties: { name: 'Canada' },
        geometry: { type: 'Polygon', coordinates: [[[-141,49],[-141,70],[-52,70],[-52,49],[-141,49]]] } },
      { type: 'Feature', properties: { name: 'France' },
        geometry: { type: 'Polygon', coordinates: [[[-5,42],[-5,51],[8,51],[8,42],[-5,42]]] } },
      { type: 'Feature', properties: { name: 'United Kingdom' },
        geometry: { type: 'Polygon', coordinates: [[[-8,50],[-8,59],[2,59],[2,50],[-8,50]]] } }
    ];
    cachedPoliticalAt = (lat, lng) => ({
      countries: lng < -60 ? ['United States of America'] :
        lng < -50 ? ['Canada'] : lng < 0 ? ['United Kingdom'] : ['France']
    });
    AppState.homeBase = { name: 'Test Base', lat: 40.7, lng: -74 };
    AppState.expeditions = [{
      id: 'global-route-test', name: 'Atlantic Flight', startDate: '2026-06-01',
      endDate: '2026-06-02', transitTags: ['flight'],
      countyIds: [], parkIds: [], customPoiIds: [],
      routeStops: [
        { kind: 'place', name: 'New York', coords: [40.7,-74] },
        { kind: 'place', name: 'London', coords: [51.5,-0.1] }
      ],
      routeCoords: [[40.7,-74],[51.5,-0.1]],
      routeLegs: [{
        mode: 'flight', routeSource: 'direct',
        routeCoords: [[40.7,-74],[51.5,-0.1]]
      }]
    }, {
      id: 'legacy-flight-route-test', name: 'Legacy Multi-stop Flight', startDate: '2026-06-03',
      endDate: '2026-06-04', transitTags: ['flight'],
      countyIds: [], parkIds: [], customPoiIds: [],
      routeStops: [
        { kind: 'place', name: 'A', coords: [10,20] },
        { kind: 'place', name: 'B', coords: [30,40] },
        { kind: 'place', name: 'C', coords: [50,60] }
      ],
      routeCoords: [[10,20],[30,40],[50,60]]
    }, {
      id: 'europe-route-test', name: 'European Weekend', startDate: '2025-06-03',
      endDate: '2025-06-04', transitTags: ['train'],
      countyIds: [], parkIds: [], customPoiIds: [],
      routeStops: [
        { kind: 'place', name: 'Paris', coords: [48.9,2.3] },
        { kind: 'place', name: 'London', coords: [51.5,-0.1] }
      ],
      routeCoords: [[48.9,2.3],[51.5,-0.1]],
      routeLegs: [{
        mode: 'train', routeSource: 'direct',
        routeCoords: [[48.9,2.3],[51.5,-0.1]]
      }]
    }, {
      id: 'water-route-test', name: 'Water Transit', startDate: '2025-06-05',
      endDate: '2025-06-06', transitTags: ['ferry'],
      countyIds: [], parkIds: [], customPoiIds: [],
      routeStops: [
        { kind: 'place', name: 'New York', coords: [40.7,-74] },
        { kind: 'place', name: 'Bermuda', coords: [32.3,-64.8] }
      ],
      routeCoords: [[40.7,-74],[32.3,-64.8]],
      routeLegs: [{
        mode: 'ferry', routeSource: 'direct',
        routeCoords: [[40.7,-74],[32.3,-64.8]]
      }]
    }, {
      id: 'road-route-test', name: 'Road Trip', startDate: '2025-06-07',
      endDate: '2025-06-08', transitTags: ['road'],
      countyIds: [], parkIds: [], customPoiIds: [],
      routeStops: [
        { kind: 'place', name: 'New York', coords: [40.7,-74] },
        { kind: 'place', name: 'Washington', coords: [38.9,-77] }
      ],
      routeCoords: [[40.7,-74],[38.9,-77]],
      routeLegs: [{
        mode: 'road', routeSource: 'direct',
        routeCoords: [[40.7,-74],[38.9,-77]]
      }]
    }];
    globalRoutesOpen = false;
    globalRoutesScope = 'global';
    globalRoutesYear = 'all';
    globalRoutesAtlasStyle = 'midnight';
    globalRoutesVisibleExpeditions = [];
  `, context);
  colorMode.value = 'mode';
  lineStyle.value = 'auto';
  showStops.checked = true;
  showTitle.checked = false;
  customTitle.value = '';
  customTitle.disabled = true;
  try {
    toggle.handlers.click();
    assert.equal(albersUsaProjectionCalls, 0);
    assert.equal(JSON.stringify(mapFitExtents.at(-1)), '[[24,24],[1176,550]]');
    const svg = element('svgGlobalRoutesMap').innerHTML;
    assert.match(svg, /class="global-country"/);
    assert.match(svg, /class="global-route"/);
    const interpolatedPairs = flightInterpolations.map(points => JSON.stringify(points));
    assert.ok(interpolatedPairs.includes('[[20,10],[40,30]]'),
      'legacy multi-stop flights should draw the arc from the first to second stop');
    assert.ok(interpolatedPairs.includes('[[40,30],[60,50]]'),
      'legacy multi-stop flights should draw the arc from the second to third stop');
    assert.match(svg, /stroke="#94a3b8"/);
    assert.match(svg, /stroke="#f97316"/, 'road routes should be orange');
    assert.match(svg, /stroke="#38bdf8"/, 'ferry routes should remain blue');
    assert.match(svg, /stroke-dasharray="6 5"/);
    assert.doesNotMatch(svg, /class="global-routes-title-overlay"/);
    assert.match(svg, /id="globalRoutesBrandWatermark" transform="translate\(24 520\)"/);
    assert.match(svg, /id="globalRoutesBrandLogo" href="assets\/logos\/simplified-cartovella-logo-1\.png"/);
    assert.doesNotMatch(svg, /id="globalRoutesBrandWatermark"[^]*?<rect/);
    assert.doesNotMatch(svg, /class="global-routes-explorer-info"/);
    assert.match(html, /<option value="mode">By Transit Mode<\/option>/);
    assert.match(html, /id="globalRoutesShowStops" type="checkbox" checked/);
    assert.match(html, /id="globalRoutesShowTitle" type="checkbox" class=/);
    assert.match(html, /id="globalRoutesShowYearTitle" type="checkbox"/);
    assert.match(html, /id="globalRoutesShowExplorerInfo" type="checkbox"/);
    assert.match(html, /<option value="parchment">Parchment<\/option>/);
    assert.match(html, /placeholder="Optional map title\.\.\."/);
    assert.match(html, /id="globalRoutesTransitLegend"/);
    assert.match(html, /text-orange-500">● Drive<\/span>/);
    assert.match(html, /text-cyan-400">● AWD<\/span>/);
    assert.doesNotMatch(html, /● Drive\/AWD/);

    atlasStyle.value = 'parchment';
    atlasStyle.handlers.change({ currentTarget: atlasStyle });
    const parchmentSvg = element('svgGlobalRoutesMap').innerHTML;
    assert.match(parchmentSvg, /class="global-routes-ocean"[^>]*fill="#183b56"/);
    assert.match(parchmentSvg, /class="global-country" fill="#987348" stroke="#493625"/);
    assert.equal(vm.runInContext('GLOBAL_ROUTE_MAP_STYLES.parchment.visited', context), '#5c4330');
    atlasStyle.value = 'midnight';
    atlasStyle.handlers.change({ currentTarget: atlasStyle });

    colorMode.value = 'gold';
    colorMode.handlers.change({ currentTarget: colorMode });
    let routePaths = [...element('svgGlobalRoutesMap').innerHTML.matchAll(/<path class="global-route"[^>]*>/g)]
      .map(([tag]) => tag);
    assert.ok(routePaths.length > 0);
    assert.ok(routePaths.every(tag => tag.includes('stroke="#fac60b"')));
    assert.match(element('svgGlobalRoutesMap').innerHTML, /<circle class="global-route-stop"[^>]*fill="#fac60b"/);
    assert.equal(routeLegend.classList.contains('hidden'), true);

    lineStyle.value = 'solid';
    lineStyle.handlers.change({ currentTarget: lineStyle });
    routePaths = [...element('svgGlobalRoutesMap').innerHTML.matchAll(/<path class="global-route"[^>]*>/g)]
      .map(([tag]) => tag);
    assert.ok(routePaths.every(tag => !tag.includes('stroke-dasharray=')));
    lineStyle.value = 'dotted';
    lineStyle.handlers.change({ currentTarget: lineStyle });
    routePaths = [...element('svgGlobalRoutesMap').innerHTML.matchAll(/<path class="global-route"[^>]*>/g)]
      .map(([tag]) => tag);
    assert.ok(routePaths.every(tag => tag.includes('stroke-dasharray="2 5"') &&
      tag.includes('stroke-linecap="round"')));
    lineStyle.value = 'auto';
    lineStyle.handlers.change({ currentTarget: lineStyle });

    customTitle.value = '  Custom route poster  ';
    showTitle.checked = true;
    showTitle.handlers.change({ currentTarget: showTitle });
    assert.equal(customTitle.disabled, false);
    assert.equal(customTitleWrap.classList.contains('hidden'), false);
    assert.equal(yearTitleWrap.classList.contains('hidden'), false);
    assert.equal(mapFitExtents.at(-1)[0][1], 54, 'the title gets a compact space above the map');
    assert.match(element('svgGlobalRoutesMap').innerHTML, /class="global-routes-title-overlay"[^>]*><text[^>]*>Custom route poster<\/text>/);
    const exportedTitleMap = routeMapSvg.cloneNode(true);
    assert.match(exportedTitleMap.innerHTML, /class="global-routes-title-overlay"/);
    assert.match(exportedTitleMap.innerHTML, /id="globalRoutesBrandWatermark"/);
    customTitle.value = ' ';
    customTitle.handlers.input();
    assert.match(element('svgGlobalRoutesMap').innerHTML, />Global<\/text>/);
    showYearTitle.checked = true;
    showYearTitle.handlers.change({ currentTarget: showYearTitle });
    assert.doesNotMatch(element('svgGlobalRoutesMap').innerHTML, /All Years · Global/);
    routeYear.value = '2026';
    routeYear.handlers.change({ currentTarget: routeYear });
    assert.match(element('svgGlobalRoutesMap').innerHTML, /2026 · Global/);
    showYearTitle.checked = false;
    showYearTitle.handlers.change({ currentTarget: showYearTitle });
    assert.doesNotMatch(element('svgGlobalRoutesMap').innerHTML, /2026 · Global/);
    routeYear.value = 'all';
    routeYear.handlers.change({ currentTarget: routeYear });
    showExplorerInfo.checked = true;
    showExplorerInfo.handlers.change({ currentTarget: showExplorerInfo });
    const explorerInfoSvg = element('svgGlobalRoutesMap').innerHTML;
    assert.match(explorerInfoSvg, /class="global-routes-explorer-info"[^]*?y="550"/);
    showExplorerInfo.checked = false;
    showExplorerInfo.handlers.change({ currentTarget: showExplorerInfo });
    assert.doesNotMatch(element('svgGlobalRoutesMap').innerHTML, /class="global-routes-explorer-info"/);
    showTitle.checked = false;
    showTitle.handlers.change({ currentTarget: showTitle });
    assert.doesNotMatch(element('svgGlobalRoutesMap').innerHTML, /class="global-routes-title-overlay"/);
    const countryPaths = markup => [...markup.matchAll(/<path class="global-country"[^>]* d="([^"]*)"/g)]
      .map(match => match[1]);
    assert.deepEqual(countryPaths(element('svgGlobalRoutesMap').innerHTML),countryPaths(svg),
      'hiding the title restores the original full-size map geometry, including cached views');
    assert.equal(customTitle.disabled, true);
    assert.equal(customTitleWrap.classList.contains('hidden'), true);
    assert.equal(yearTitleWrap.classList.contains('hidden'), true);
    showStops.checked = false;
    showStops.handlers.change({ currentTarget: showStops });
    assert.doesNotMatch(element('svgGlobalRoutesMap').innerHTML, /class="global-route-stop"/);
    showStops.checked = true;
    showStops.handlers.change({ currentTarget: showStops });
    colorMode.value = 'mode';
    colorMode.handlers.change({ currentTarget: colorMode });
    assert.equal(routeLegend.classList.contains('hidden'), false);
    assert.equal(classLists.get('travelGlobalRoutesPanel').state.hidden, false);
    assert.equal(classLists.get('travelLogFeed').state.hidden, true);
    assert.equal(classLists.get('btnExportRoutesPng').state.hidden, false);
    assert.equal(toggleAttributes['aria-expanded'], 'true');
    assert.equal(toggleAttributes['aria-pressed'], 'true');
    assert.ok(toggle.innerHTML.includes('ph-notebook'));
    assert.ok(toggle.innerHTML.includes('Travel Log'));
    assert.equal(toggleAttributes['aria-label'], 'Return to Travel Log');
    assert.equal(routeYear.value, 'all');
    assert.match(routeYear.innerHTML, /value="2026">2026/);
    assert.match(routeYear.innerHTML, /value="2025">2025/);
    assert.match(html, /Atlas styles recolor the built-in vector map; no external basemap tiles are loaded/);
    assert.match(html, /● Water Transit/);
    assert.match(html, /<footer[^>]*>[\s\S]*?Cartovella<\/span>/);

    routeYear.value = '2025';
    routeYear.handlers.change({ currentTarget: routeYear });
    let yearlySvg = element('svgGlobalRoutesMap').innerHTML;
    assert.doesNotMatch(yearlySvg, /Atlantic Flight/);
    assert.match(yearlySvg, /European Weekend/);
    assert.match(element('globalRoutesScopeStatus').textContent, /for 2025/);
    context.document.createElementNS = (namespace, name) => ({
      namespace, name, attributes: {}, children: [], textContent: '',
      setAttribute(key, value) { this.attributes[key] = value; },
      appendChild(child) { this.children.push(child); }
    });
    assert.doesNotMatch(expeditionUi, /appendGlobalRoutesExportYearTitle\(svg,/);

    const exportLayoutAttributes = {};
    const exportOcean = { attributes: {}, setAttribute(key, value) { this.attributes[key] = value; } };
    const exportZoom = { attributes: {}, setAttribute(key, value) { this.attributes[key] = value; } };
    context.routeMapLayoutSvg = {
      setAttribute(key, value) { exportLayoutAttributes[key] = value; },
      querySelector(selector) {
        return selector === '.global-routes-ocean' ? exportOcean : exportZoom;
      }
    };
    vm.runInContext('prepareGlobalRoutesExportSvg(routeMapLayoutSvg)', context);
    assert.equal(exportLayoutAttributes.viewBox, '0 0 1200 580');
    assert.equal(exportLayoutAttributes.height, '1160');
    assert.equal(exportOcean.attributes.height, '580');
    assert.equal(exportZoom.attributes.transform, 'translate(0,0) scale(1)');

    routeYear.value = 'all';
    routeYear.handlers.change({ currentTarget: routeYear });
    atlasStyle.value = 'classic';
    atlasStyle.handlers.change({ currentTarget: atlasStyle });
    assert.match(element('svgGlobalRoutesMap').innerHTML, /fill="#dceaf2"/);
    assert.match(element('svgGlobalRoutesMap').innerHTML, /fill="#f5f1e6"/);
    atlasStyle.value = 'parchment';
    atlasStyle.handlers.change({ currentTarget: atlasStyle });
    assert.match(element('svgGlobalRoutesMap').innerHTML, /fill="#183b56"/);
    assert.match(element('svgGlobalRoutesMap').innerHTML, /fill="#987348"/);
    atlasStyle.value = 'midnight';
    atlasStyle.handlers.change({ currentTarget: atlasStyle });

    assert.equal(domesticOption.disabled, false);
    assert.equal(continentOption.disabled, false);
    assert.match(continentOption.textContent, /North America/);
    vm.runInContext('globalThis.routeMapScopeSavedHomeBase = AppState.homeBase; AppState.homeBase = null', context);
    routeScope.value = 'domestic';
    routeScope.handlers.change({ currentTarget: routeScope });
    assert.equal(routeScope.value, 'global');
    assert.equal(domesticOption.disabled, true);
    assert.equal(continentOption.disabled, true);
    assert.match(element('globalRoutesScopeStatus').textContent, /Domestic view needs a recognized home country/);

    vm.runInContext('AppState.homeBase = routeMapScopeSavedHomeBase; delete globalThis.routeMapScopeSavedHomeBase', context);
    routeScope.value = 'global';
    routeScope.handlers.change({ currentTarget: routeScope });
    routeScope.value = 'domestic';
    routeScope.handlers.change({ currentTarget: routeScope });
    assert.equal(albersUsaProjectionCalls, 1);
    let regionalSvg = element('svgGlobalRoutesMap').innerHTML;
    assert.match(regionalSvg, /<title>United States of America<\/title>/);
    assert.doesNotMatch(regionalSvg, /<title>France<\/title>|<title>United Kingdom<\/title>/);
    assert.match(regionalSvg, /Atlantic Flight/);
    assert.doesNotMatch(regionalSvg, /European Weekend/);
    assert.match(element('globalRoutesScopeStatus').textContent, /Domestic · United States of America/);

    routeScope.value = 'continental';
    routeScope.handlers.change({ currentTarget: routeScope });
    assert.equal(albersUsaProjectionCalls, 1);
    regionalSvg = element('svgGlobalRoutesMap').innerHTML;
    assert.match(regionalSvg, /<title>United States of America<\/title>/);
    assert.match(regionalSvg, /<title>Canada<\/title>/);
    assert.doesNotMatch(regionalSvg, /<title>France<\/title>|<title>United Kingdom<\/title>/);
    assert.match(regionalSvg, /Atlantic Flight/);
    assert.doesNotMatch(regionalSvg, /European Weekend/);
    assert.match(element('globalRoutesScopeStatus').textContent, /Continental · North America/);

    vm.runInContext("AppState.homeBase = { name: 'France Base', lat: 48.9, lng: 2.3 }", context);
    routeScope.value = 'domestic';
    routeScope.handlers.change({ currentTarget: routeScope });
    assert.equal(albersUsaProjectionCalls, 1);
    regionalSvg = element('svgGlobalRoutesMap').innerHTML;
    assert.match(regionalSvg, /<title>France<\/title>/);
    assert.doesNotMatch(regionalSvg, /<title>United States of America<\/title>/);

    vm.runInContext("AppState.homeBase = { name: 'Test Base', lat: 40.7, lng: -74 }", context);
    routeScope.value = 'global';
    routeScope.handlers.change({ currentTarget: routeScope });
    element('btnReturnToTravelLog').handlers.click();
    assert.equal(classLists.get('travelGlobalRoutesPanel').state.hidden, true);
    assert.equal(classLists.get('travelLogFeed').state.hidden, false);
    assert.equal(classLists.get('btnExportRoutesPng').state.hidden, true);
    assert.equal(toggleAttributes['aria-expanded'], 'false');
    assert.equal(toggleAttributes['aria-pressed'], 'false');
    assert.ok(toggle.innerHTML.includes('ph-path'));
    assert.ok(toggle.innerHTML.includes('Route Map'));
    assert.equal(toggleAttributes['aria-label'], 'Show Route Map');
  } finally {
    for (const [id, entry] of classLists) element(id).classList = entry.original;
    if (originalSvgCloneNode === undefined) delete routeMapSvg.cloneNode;
    else routeMapSvg.cloneNode = originalSvgCloneNode;
    routeControlStates.forEach(({ control, value, checked, disabled }) => {
      control.value = value;
      control.checked = checked;
      control.disabled = disabled;
    });
    routeClassStates.forEach(({ control, hidden }) => control.classList.toggle('hidden', hidden));
    toggle.setAttribute = originalSetAttribute;
    context.cachedPoliticalAt = originalPoliticalAt;
    if (originalCreateElementNS === undefined) delete context.document.createElementNS;
    else context.document.createElementNS = originalCreateElementNS;
    delete context.routeMapLayoutSvg;
    context.d3 = previousD3;
    vm.runInContext(`
      AppState.expeditions = routeMapTestSaved.expeditions;
      AppState.homeBase = routeMapTestSaved.homeBase;
      worldGeoJson = routeMapTestSaved.worldGeoJson;
      globalRoutesOpen = routeMapTestSaved.open;
      globalRoutesZoomBehavior = routeMapTestSaved.zoom;
      globalRoutesScope = routeMapTestSaved.scope;
      globalRoutesYear = routeMapTestSaved.year;
      globalRoutesAtlasStyle = routeMapTestSaved.atlasStyle;
      globalRoutesVisibleExpeditions = routeMapTestSaved.visibleExpeditions;
      cachedPoliticalAt = routeMapTestSaved.politicalAt;
      delete globalThis.routeMapScopeSavedHomeBase;
      delete globalThis.routeMapTestSaved;
    `, context);
  }
});
check('route atlases reuse projected geography and route paths but invalidate changed views and datasets', () => {
  const previousD3=context.d3;
  let fits=0,paths=0;
  context.d3={
    ...previousD3,
    geoNaturalEarth1:()=>({fitExtent(){fits++;return this;}}),
    geoAlbersUsa:()=>({fitExtent(){fits++;return this;}}),
    geoPath:()=>()=>`path-${++paths}`,
    geoGraticule:()=>({})
  };
  try {
    const result=vm.runInContext(`(()=>{
      const saved={worldGeoJson,globalRouteGeographyCache};
      try {
        worldGeoJson=[{type:'Feature',properties:{name:'Test'},geometry:{type:'Polygon',coordinates:[]}}];
        const before=globalRouteGeography('global','US',worldGeoJson,24);
        const warm=globalRouteGeography('global','CA',worldGeoJson,24);
        const title=globalRouteGeography('global','CA',worldGeoJson,54);
        const route=[[0,0],[1,1],[2,2]];
        const first=globalRouteLegPath({mode:'road',routeSource:'uploaded',coords:route},before);
        const repeated=globalRouteLegPath({mode:'road',routeSource:'uploaded',coords:route},before);
        const changed=globalRouteLegPath({mode:'road',routeSource:'uploaded',coords:route.slice()},before);
        worldGeoJson=[...worldGeoJson];
        const dataset=globalRouteGeography('global','CA',worldGeoJson,24);
        return {reused:before===warm,titleChanged:before!==title,datasetChanged:before!==dataset,
          routeReused:first===repeated,routeReplaced:first!==changed};
      } finally {({worldGeoJson,globalRouteGeographyCache}=saved);}
    })()`,context);
    assert.deepEqual(JSON.parse(JSON.stringify(result)),{
      reused:true,titleChanged:true,datasetChanged:true,routeReused:true,routeReplaced:true
    });
    assert.equal(fits,3);
    assert.equal(paths,8,'six background paths and two distinct route geometries');
  } finally {context.d3=previousD3;}
});
check('route edits preserve explicit trip-sharing consent and selected photos', () => {
  const saved = vm.runInContext('({trips:AppState.expeditions, expeditionEditingId, expeditionDraft})', context);
  try {
    vm.runInContext(`
      AppState.expeditions=[{
        id:'consent-edit', journal:'Keep this memory', photos:['data:image/jpeg;base64,YQ=='],
        publicSharing:{enabled:true,includeDetails:false,includeJournal:true,photoIndexes:[0]}
      }];
      expeditionEditingId='consent-edit'; expeditionDraft=[];
    `, context);
    const edited = vm.runInContext('draftExpedition([])', context);
    assert.ok(edited.publicSharing, 'editing must not discard explicit sharing settings');
    assert.deepEqual(JSON.parse(JSON.stringify(edited.publicSharing)), {
      enabled: true, includeDetails: false, includeJournal: true, photoIndexes: [0]
    });
    assert.equal(edited.journal, 'Keep this memory');
    assert.equal(edited.photos.length, 1);
    vm.runInContext('expeditionEditingId=null', context);
    assert.equal(vm.runInContext('draftExpedition([]).publicSharing?.enabled === true', context), false);
  } finally {
    context.adversarialSaved = saved;
    vm.runInContext(`AppState.expeditions=adversarialSaved.trips;
      ({expeditionEditingId,expeditionDraft}=adversarialSaved); delete globalThis.adversarialSaved`, context);
  }
});
await checkAsync('late rarity responses cannot overwrite edited itineraries but can merge into journal edits', async () => {
  const saved = vm.runInContext(`({
    trips:AppState.expeditions, viewOnly:AppState.viewOnly, updateExpedition, refreshTravelUI,
    lookup:window.lookupCachedOrSharedRarity, appraisal:window.showFieldAppraisal
  })`, context);
  let release;
  let updates = 0;
  const originalRefresh = context.refreshTravelUI;
  try {
    context.window.lookupCachedOrSharedRarity = () => new Promise(resolve => { release = resolve; });
    context.window.showFieldAppraisal = () => {};
    context.refreshTravelUI = () => {};
    context.updateExpedition = updated => {
      updates++;
      vm.runInContext('AppState.expeditions', context)[0] = updated;
    };
    for (const editItinerary of [true, false]) {
      vm.runInContext(`AppState.viewOnly=false;AppState.expeditions=[{
        id:'late-rarity',journal:'Before',routeStops:[
          {kind:'place',id:'stop',name:'Original',coords:[10,20]}
        ]
      }]`, context);
      const request = vm.runInContext("enrichExpeditionStopRarities('late-rarity')", context);
      assert.equal(typeof release, 'function');
      vm.runInContext(`AppState.expeditions[0]={
        ...AppState.expeditions[0],journal:'Edited while loading'
        ${editItinerary ? ",routeStops:[{kind:'place',id:'stop',name:'Moved',coords:[30,40]}]" : ''}
      }`, context);
      release({ rarityTier: 'Deep Cut' });
      await request;
      assert.equal(vm.runInContext('AppState.expeditions[0].journal', context), 'Edited while loading');
      assert.equal(vm.runInContext('AppState.expeditions[0].routeStops[0].name', context),
        editItinerary ? 'Moved' : 'Original');
      assert.equal(updates, editItinerary ? 0 : 1);
      if (!editItinerary) {
        assert.equal(vm.runInContext('AppState.expeditions[0].routeStops[0].rarityTier', context), 'Deep Cut');
      }
    }
  } finally {
    context.refreshTravelUI = originalRefresh;
    context.updateExpedition = saved.updateExpedition;
    context.window.lookupCachedOrSharedRarity = saved.lookup;
    context.window.showFieldAppraisal = saved.appraisal;
    context.adversarialSaved = saved;
    vm.runInContext(`AppState.expeditions=adversarialSaved.trips;
      AppState.viewOnly=adversarialSaved.viewOnly;delete globalThis.adversarialSaved`, context);
  }
});
await checkAsync('manual save waits for browser storage and never announces success after an asynchronous failure', async () => {
  const saved = vm.runInContext('({saveState,showNotification,setCloudStatus,cloudSession,viewOnly:AppState.viewOnly})', context);
  const notices = [];
  let release;
  try {
    context.saveState = () => new Promise(resolve => { release = resolve; });
    context.showNotification = title => { notices.push(title); };
    context.setCloudStatus = () => {};
    vm.runInContext('cloudSession=null;AppState.viewOnly=false', context);
    const failed = vm.runInContext('handleManualSave()', context);
    assert.deepEqual(notices, [], 'pending writes are not yet saved');
    release(false);
    await failed;
    assert.ok(!notices.includes('Saved on this device'));
    notices.length = 0;
    const success = vm.runInContext('handleManualSave()', context);
    release(true);
    await success;
    assert.deepEqual(notices, ['Saved on this device']);
    notices.length = 0;
    context.saveState = async () => { throw new Error('transaction aborted'); };
    await vm.runInContext('handleManualSave()', context);
    assert.deepEqual(notices, ['Save Failed']);
  } finally {
    context.saveState = saved.saveState;
    context.showNotification = saved.showNotification;
    context.setCloudStatus = saved.setCloudStatus;
    context.adversarialSaved = saved;
    vm.runInContext(`cloudSession=adversarialSaved.cloudSession;
      AppState.viewOnly=adversarialSaved.viewOnly;delete globalThis.adversarialSaved`, context);
  }
});
await checkAsync('a failed draft database open is retryable without reloading or losing the draft', async () => {
  const savedDb = vm.runInContext('expeditionDraftDbPromise', context);
  const savedIndexedDb = context.indexedDB;
  const database = {};
  let opens = 0;
  try {
    vm.runInContext('expeditionDraftDbPromise=null', context);
    context.indexedDB = {
      open() {
        opens++;
        const request = {};
        queueMicrotask(() => {
          if (opens === 1) {
            request.error = new Error('temporarily blocked');
            request.onerror();
          } else {
            request.result = database;
            request.onsuccess();
          }
        });
        return request;
      }
    };
    await assert.rejects(vm.runInContext('expeditionDraftDatabase()', context), /temporarily blocked/);
    assert.equal(await vm.runInContext('expeditionDraftDatabase()', context), database);
    assert.equal(opens, 2);
  } finally {
    context.indexedDB = savedIndexedDb;
    context.adversarialSavedDb = savedDb;
    vm.runInContext('expeditionDraftDbPromise=adversarialSavedDb;delete globalThis.adversarialSavedDb', context);
  }
});
await checkAsync('aborted draft reads reject instead of leaving recovery permanently pending', async () => {
  const transaction = { objectStore: () => ({ get: () => ({}) }) };
  const pending = context.readDraftFromDatabase({ transaction: () => transaction });
  let outcome = 'pending';
  const settled = pending.then(() => { outcome = 'resolved'; }, () => { outcome = 'rejected'; });
  transaction.onabort?.();
  await Promise.resolve();
  assert.equal(outcome, 'rejected');
  await settled;
});
await checkAsync('route preview regeneration never returns an old cached image when the new image is oversized', async () => {
  const saved = vm.runInContext(`({
    trips:AppState.expeditions, renderGlobalRoutesMap, travelLogLegs,
    publicRouteMapThumbnailCacheKey,publicRouteMapThumbnailCache,
    globalRoutesScope,globalRoutesYear,globalRoutesAtlasStyle
  })`, context);
  const original = {
    Image: context.Image, URL: context.URL, Blob: context.Blob,
    XMLSerializer: context.XMLSerializer, createElement: context.document.createElement,
    clone: element('svgGlobalRoutesMap').cloneNode
  };
  let revoked = 0;
  let oversized = true;
  try {
    context.renderGlobalRoutesMap = () => {};
    context.travelLogLegs = () => [{ coords: [[0, 0], [1, 1]] }];
    context.Image = class { set src(value) { this.onload(); } };
    context.URL = { createObjectURL: () => 'blob:adversarial', revokeObjectURL() { revoked++; } };
    context.Blob = class {};
    context.XMLSerializer = class { serializeToString() { return '<svg>new itinerary</svg>'; } };
    context.document.createElement = () => ({
      getContext: () => ({ drawImage() {} }),
      toDataURL: () => oversized ? 'x'.repeat(64001) : 'data:image/jpeg;base64,bmV3'
    });
    element('svgGlobalRoutesMap').cloneNode = () => ({ setAttribute() {} });
    vm.runInContext(`
      AppState.expeditions=[{publicSharing:{enabled:true,includeDetails:true}}];
      publicRouteMapThumbnailCacheKey='old itinerary';
      publicRouteMapThumbnailCache='data:image/jpeg;base64,b2xk';
    `, context);
    await assert.rejects(vm.runInContext('buildPublicRouteMapThumbnail()', context), /size limit/);
    assert.equal(vm.runInContext('publicRouteMapThumbnailCacheKey', context), 'old itinerary');
    oversized = false;
    assert.equal(await vm.runInContext('buildPublicRouteMapThumbnail()', context), 'data:image/jpeg;base64,bmV3');
    assert.equal(revoked, 2, 'both failed and successful renders release blob URLs');
  } finally {
    context.renderGlobalRoutesMap = saved.renderGlobalRoutesMap;
    context.travelLogLegs = saved.travelLogLegs;
    Object.assign(context, { Image: original.Image, URL: original.URL, Blob: original.Blob,
      XMLSerializer: original.XMLSerializer });
    context.document.createElement = original.createElement;
    element('svgGlobalRoutesMap').cloneNode = original.clone;
    context.adversarialSaved = saved;
    vm.runInContext(`AppState.expeditions=adversarialSaved.trips;
      ({publicRouteMapThumbnailCacheKey,publicRouteMapThumbnailCache,
        globalRoutesScope,globalRoutesYear,globalRoutesAtlasStyle}=adversarialSaved);
      delete globalThis.adversarialSaved`, context);
  }
});
await checkAsync('cloud sync cannot upload the previous account passport after account changes during preview generation', async () => {
  const saved = vm.runInContext(`({
    cloudSession,cloudHydrated,cloudSyncInProgress,buildPublicSummaryStats,calculateStats,
    cloudFetch,setCloudStatus,viewOnly:AppState.viewOnly
  })`, context);
  let release;
  let uploads = 0;
  try {
    context.buildPublicSummaryStats = () => new Promise(resolve => { release = resolve; });
    context.calculateStats = () => ({});
    context.cloudFetch = async () => { uploads++; return { ok: true }; };
    context.setCloudStatus = () => {};
    vm.runInContext(`AppState.viewOnly=false;cloudHydrated=true;cloudSyncInProgress=false;
      cloudSession={access_token:'test-session-a',user:{id:'account-a'}}`, context);
    const pending = vm.runInContext('syncToCloud()', context);
    vm.runInContext("cloudSession={access_token:'test-session-b',user:{id:'account-b'}}", context);
    release({});
    assert.equal(await pending, false);
    assert.equal(uploads, 0, 'old account data must never be submitted under the new account');
  } finally {
    context.buildPublicSummaryStats = saved.buildPublicSummaryStats;
    context.calculateStats = saved.calculateStats;
    context.cloudFetch = saved.cloudFetch;
    context.setCloudStatus = saved.setCloudStatus;
    context.adversarialSaved = saved;
    vm.runInContext(`({cloudSession,cloudHydrated,cloudSyncInProgress}=adversarialSaved);
      AppState.viewOnly=adversarialSaved.viewOnly;delete globalThis.adversarialSaved`, context);
  }
});
await checkAsync('late authenticated responses are rejected instead of being retried under another account', async () => {
  const saved = vm.runInContext('({cloudSession,fetchWithCloudTimeout,refreshCloudSession})', context);
  let release;
  let refreshes = 0;
  try {
    context.fetchWithCloudTimeout = () => new Promise(resolve => { release = resolve; });
    context.refreshCloudSession = async () => { refreshes++; return false; };
    vm.runInContext("cloudSession={access_token:'test-session-a',user:{id:'account-a'}}", context);
    const pending = vm.runInContext("cloudFetch('https://example.test/account-a')", context);
    vm.runInContext("cloudSession={access_token:'test-session-b',user:{id:'account-b'}}", context);
    release({ status: 401 });
    await assert.rejects(pending, /account.*changed/i);
    assert.equal(refreshes, 0);
  } finally {
    context.fetchWithCloudTimeout = saved.fetchWithCloudTimeout;
    context.refreshCloudSession = saved.refreshCloudSession;
    context.adversarialSaved = saved;
    vm.runInContext('cloudSession=adversarialSaved.cloudSession;delete globalThis.adversarialSaved', context);
  }
});
await checkAsync('a cloud passport arriving after an account switch never changes local progress or opens a conflict', async () => {
  const saved = vm.runInContext(`({
    cloudSession,cloudHydrated,cloudFetch,ensureAuthPublicUsername,setCloudStatus,
    unlockAllPrimaryFeatures,renderLoadedCloudPassport,showCloudConflict,
    passport:JSON.stringify(passportPayload()),viewOnly:AppState.viewOnly
  })`, context);
  let release;
  let mutations = 0;
  let markBodyRequested;
  const bodyRequested = new Promise(resolve => { markBodyRequested = resolve; });
  try {
    context.cloudFetch = async () => ({
      ok: true, json: () => new Promise(resolve => {
        release = resolve;
        markBodyRequested();
      })
    });
    context.ensureAuthPublicUsername = () => {};
    context.setCloudStatus = () => {};
    context.unlockAllPrimaryFeatures = () => { mutations++; };
    context.renderLoadedCloudPassport = async () => { mutations++; };
    context.showCloudConflict = () => { mutations++; };
    vm.runInContext(`AppState.viewOnly=false;
      cloudSession={access_token:'test-session-a',user:{id:'account-a'}}`, context);
    const pending = vm.runInContext('loadFromCloud()', context);
    await bodyRequested;
    assert.equal(typeof release, 'function');
    vm.runInContext("cloudSession={access_token:'test-session-b',user:{id:'account-b'}}", context);
    release([{ passport_data: { version: 2, pins: { yell: 'v' } } }]);
    assert.equal(await pending, false);
    assert.equal(mutations, 0);
    assert.equal(vm.runInContext('JSON.stringify(passportPayload())', context), saved.passport);
  } finally {
    for (const name of ['cloudFetch','ensureAuthPublicUsername','setCloudStatus',
      'unlockAllPrimaryFeatures','renderLoadedCloudPassport','showCloudConflict']) context[name] = saved[name];
    context.adversarialSaved = saved;
    vm.runInContext(`({cloudSession,cloudHydrated}=adversarialSaved);
      AppState.viewOnly=adversarialSaved.viewOnly;delete globalThis.adversarialSaved`, context);
  }
});
check('audit: locked primary tabs cannot be opened programmatically before onboarding unlocks them', () => {
  const result = vm.runInContext(`(() => {
    const saved = { stats: calculateStats, onboarding, homeBase: AppState.homeBase, viewOnly: AppState.viewOnly,
      tab: AppState.currentTab, profileOnlyView };
    try {
      calculateStats = () => ({ level: 1 });
      onboarding = { unlockedAll: false, chosenTools: ['scratch'] };
      AppState.homeBase = { name: 'Home', lat: 0, lng: 0, radiusKm: 30 };
      AppState.viewOnly = false; profileOnlyView = false; AppState.currentTab = 'map';
      const opened = ['bucketlist', 'travel', 'passport', 'guild'].map(tab => switchTab(tab));
      return { opened, tab: AppState.currentTab, unlocked: [...unlockedPrimaryTabs(1)].sort(),
        noHome: (AppState.homeBase = null, [...unlockedPrimaryTabs(1)]) };
    } finally {
      calculateStats = saved.stats; onboarding = saved.onboarding; AppState.homeBase = saved.homeBase;
      AppState.viewOnly = saved.viewOnly; AppState.currentTab = saved.tab; profileOnlyView = saved.profileOnlyView;
    }
  })()`, context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    opened: [false, false, false, false], tab: 'map', unlocked: ['map', 'scratch'], noHome: ['map']
  });
  assert.match(html, /if \(!switchTab\(AppState\.mode === 'classic' \? 'bucketlist' : 'map'\)\) switchTab\('map'\)/);
});
check('audit: Reset All Progress restores every passport field, including mode, overrides, and character coins', () => {
  const result = vm.runInContext(`(() => {
    const saved = { passport: JSON.stringify(passportPayload()), save: saveState, location: globalThis.location,
      onboarding };
    let reloaded = false;
    try {
      saveState = () => {};
      globalThis.location = { reload() { reloaded = true; } };
      AppState.mode = 'classic';
      AppState.parkRarity = { yose: { rarityTier: 'Tourist Trap' } };
      AppState.statusOverrides = { pins: { yose: 'v' }, regions: {}, counties: {}, nationalParks: {} };
      AppState.character = { ...CharacterCreator.normalizeCharacter(), coinsSpent: 999 };
      AppState.extraPassportFields = { futureField: true };
      resetAllProgress();
      const mismatched = Object.entries(PASSPORT_FIELDS)
        .filter(([field, createDefault]) => JSON.stringify(AppState[field]) !== JSON.stringify(createDefault()))
        .map(([field]) => field);
      return { mismatched, extra: AppState.extraPassportFields, reloaded };
    } finally {
      saveState = saved.save; globalThis.location = saved.location; onboarding = saved.onboarding;
      applyPassport(migratePassport(JSON.parse(saved.passport)));
    }
  })()`, context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { mismatched: [], extra: {}, reloaded: true });
});
check('audit: the central ledger commit refuses read-only passports without mutating them', () => {
  const result = vm.runInContext(`(() => {
    const saved = { viewOnly: AppState.viewOnly, pins: JSON.stringify(AppState.pins) };
    let changed = false;
    try {
      AppState.viewOnly = true;
      try { commitLedger(() => { changed = true; AppState.pins.audit_view_only = 'v'; }); }
      catch (error) { return { message: error.message, changed, pin: AppState.pins.audit_view_only ?? null }; }
      return { message: null, changed };
    } finally {
      AppState.viewOnly = saved.viewOnly; AppState.pins = JSON.parse(saved.pins);
    }
  })()`, context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    message: 'Shared passports are read-only.', changed: false, pin: null
  });
});
check('audit: corrupt route coordinates never turn trip mileage or expedition XP into NaN', () => {
  const miles = vm.runInContext('pathDistanceMiles([[40, -105], [null, null], [41, -105], [41, -104]])', context);
  assert.ok(Number.isFinite(miles) && miles > 0);
  const xp = vm.runInContext(`expeditionExperiencePoints({
    routeStops: [{ coords: [40, -105] }, { coords: [Number.NaN, 0] }],
    routeLegs: [{ mode: 'road', routeCoords: [] }]
  })`, context);
  assert.equal(xp, 5);
});
check('perf: catalog rarity is memoized per park and invalidated by saved rarity or rarity-cache writes', () => {
  const result = vm.runInContext(`(() => {
    const saved = { parks: PARKS, parkRarity: AppState.parkRarity, lookup: CoordinateLookups.catalogParkRarity };
    let lookups = 0;
    try {
      const park = { id: 'memo-park', name: 'Memo Park', designation: 'National Park', lat: 40, lng: -105 };
      PARKS = [park];
      AppState.parkRarity = {};
      CoordinateLookups.catalogParkRarity = (...args) => { lookups++; return saved.lookup(...args); };
      for (let i = 0; i < 50; i++) destinationRarityTier(park);
      const afterRepeat = lookups;
      coordinateRarityStorage().setItem('cartovella_rarity_memo_probe', '1');
      coordinateRarityStorage().removeItem('cartovella_rarity_memo_probe');
      destinationRarityTier(park);
      const afterWrite = lookups;
      AppState.parkRarity = { 'memo-park': { rarityTier: 'Hidden Gem' } };
      const tier = destinationRarityTier(park);
      return { afterRepeat, afterWrite, final: lookups, tier, outsider: destinationRarityTier({ rarityTier: 'Deep Cut' }) };
    } finally {
      PARKS = saved.parks; AppState.parkRarity = saved.parkRarity; CoordinateLookups.catalogParkRarity = saved.lookup;
    }
  })()`, context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    afterRepeat: 1, afterWrite: 2, final: 3, tier: 'Hidden Gem', outsider: 'Deep Cut'
  });
});
check('perf: Map/Ledger switches defer one non-edit save and never schedule a cloud upload', () => {
  const result = vm.runInContext(`(() => {
    const saved = { save: saveState, sync: scheduleCloudSync, mode: AppState.mode };
    const saves = [];
    let syncs = 0;
    try {
      saveState = options => saves.push(options);
      persistModeSoon(); persistModeSoon(); persistModeSoon();
      const beforeFlush = saves.length;
      flushModeSave(); flushModeSave();
      return { beforeFlush, saves: saves.length, recordEdit: saves[0]?.recordEdit };
    } finally {
      saveState = saved.save; AppState.mode = saved.mode;
    }
  })()`, context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { beforeFlush: 0, saves: 1, recordEdit: false });
  assert.match(html, /if \(recordEdit && cloudHydrated && !AppState\.viewOnly\) scheduleCloudSync\(\);\s*\n\s*\} catch/,
    'non-edit localStorage saves do not upload to the cloud');
  assert.doesNotMatch(html, /AppState\.mode = '(?:rpg|classic)';\s*\n\s*saveState\(\);/);
});
check('perf: fog tile memory follows the device budget and is released when leaving the map', () => {
  const budgets = [[2, 16], [4, 32], [8, 96]].map(([deviceMemory, expected]) => {
    const saved = context.navigator;
    try {
      context.navigator = { userAgent: 'Desktop', maxTouchPoints: 0, deviceMemory };
      return [vm.runInContext('fogTileLimit(4)', context), vm.runInContext('fogTileLimit(140)', context), expected];
    } finally { context.navigator = saved; }
  });
  for (const [limit, perViewLimit, expected] of budgets) {
    assert.equal(limit, expected);
    assert.equal(perViewLimit, 140, 'the current view is never evicted');
  }
  const savedNavigator = context.navigator;
  try {
    context.navigator = { userAgent: 'iPhone', maxTouchPoints: 5, deviceMemory: 4 };
    const released = vm.runInContext(`(() => {
      fogBackup = { width: 10, height: 10 };
      fogTiles.set('1:0:0', {}); fogTileQueue = [{ key: 'queued' }];
      releaseFogMemory();
      return { backup: fogBackup, tiles: fogTiles.size, queue: fogTileQueue.length };
    })()`, context);
    assert.deepEqual(JSON.parse(JSON.stringify(released)), { backup: null, tiles: 0, queue: 0 });
  } finally { context.navigator = savedNavigator; }
  assert.match(html, /if \(AppState\.currentTab === 'map' && tabId !== 'map'\) releaseFogMemory\(\);/);
  assert.match(html, /const FOG_BACKUP_SCALE = 0\.5;/, 'the off-screen seed buffer is half resolution');
});
check('perf: planned route geometry is kept in a bounded most-recently-used cache', () => {
  const result = vm.runInContext(`(() => {
    const saved = [...expeditionRouteCache.entries()];
    try {
      expeditionRouteCache.clear();
      for (let i = 0; i < EXPEDITION_ROUTE_CACHE_LIMIT + 15; i++) rememberExpeditionRoute('leg-' + i, [[i, 0], [i, 1]]);
      rememberExpeditionRoute('leg-20', expeditionRouteCache.get('leg-20'));
      rememberExpeditionRoute('leg-new', [[0, 0], [1, 1]]);
      return { size: expeditionRouteCache.size, limit: EXPEDITION_ROUTE_CACHE_LIMIT,
        oldestGone: !expeditionRouteCache.has('leg-0'), refreshedKept: expeditionRouteCache.has('leg-20') };
    } finally {
      expeditionRouteCache.clear(); saved.forEach(([key, value]) => expeditionRouteCache.set(key, value));
    }
  })()`, context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { size: 40, limit: 40, oldestGone: true, refreshedKept: true });
});
check('perf: the Cabinet renders appraised places in pages instead of one card per visit', () => {
  const result = vm.runInContext(`(() => {
    const saved = { parks: PARKS, pins: AppState.pins, pois: AppState.customPois, filter: cabinetRarityFilter,
      count: cabinetVisibleCount };
    try {
      PARKS = Array.from({ length: 60 }, (_, i) => ({ id: 'cab' + i, name: 'Cabinet Park ' + i,
        designation: 'National Monument', lat: 30 + i / 10, lng: -100, state: 'Texas' }));
      AppState.pins = Object.fromEntries(PARKS.map(park => [park.id, 'v']));
      AppState.customPois = [];
      cabinetRarityFilter = 'all'; cabinetVisibleCount = CABINET_PAGE_SIZE;
      renderCabinetOfCuriosities({ metadataProgress: { rarityEntities: [] } });
      const grid = document.getElementById('rareDiscoveriesContainer');
      const count = () => (grid.innerHTML.match(/<article /g) || []).length;
      const first = { cards: count(), more: grid.innerHTML.includes('data-cabinet-show-more'),
        total: document.getElementById('rareDiscoveryTotal').textContent };
      grid.handlers.click({ target: { closest: selector => selector.includes('data-cabinet-show-more') ? {} : null } });
      const second = count();
      grid.handlers.click({ target: { closest: selector => selector.includes('data-cabinet-show-more') ? {} : null } });
      return { first, second, third: count(), moreAtEnd: grid.innerHTML.includes('data-cabinet-show-more') };
    } finally {
      PARKS = saved.parks; AppState.pins = saved.pins; AppState.customPois = saved.pois;
      cabinetRarityFilter = saved.filter; cabinetVisibleCount = saved.count;
    }
  })()`, context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    first: { cards: 24, more: true, total: '60' }, second: 48, third: 60, moreAtEnd: false
  });
});
console.log(`${checks} checks passed.`);
