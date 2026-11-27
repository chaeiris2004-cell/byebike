const config = window.OPERATOR_CONFIG;
const SEOUL_COORDINATE_BOUNDS = Object.freeze({
  minLat: 37.4,
  maxLat: 37.75,
  minLon: 126.7,
  maxLon: 127.2
});
const BOUNDARY_STYLE = {
  district: { strokeColor: '#ffffff', strokeWeight: 1.5, strokeOpacity: 0.9 },
  zoomed: { strokeColor: '#6f7f77', strokeWeight: 2, strokeOpacity: 0.7, strokeStyle: 'solid' },
  stripe: {
    dark: { strokeColor: '#1f2a25', strokeWeight: 4, strokeOpacity: 1 },
    light: { strokeColor: '#ffffff', strokeWeight: 1.4, strokeOpacity: 1 }
  },
  neutralFill: { fillColor: '#78857d', fillOpacity: 0.05 },
  zoomedSelectedFill: { fillColor: '#6f7f77', fillOpacity: 0.06 },
  shortageFillColor: '#c74735',
  surplusFillColor: '#2768a6',
  fillMaxOpacity: 0.5,
  fillSaturateRatio: 0.25
};
const horizons = [
  { key: 'now', label: '현재' },
  { key: 'h1', label: '+1시간' },
  { key: 'h2', label: '+2시간' },
  { key: 'h3', label: '+3시간' }
];
const showSourceChoices = new URLSearchParams(window.location.search).get('source') === 'live';
const initialDataSource = showSourceChoices
  ? 'seoul'
  : config.defaultDataSource === 'model' ? 'model' : 'seoul';
const state = {
  allStations: [],
  liveStations: [],
  seoulStations: [],
  dataSource: initialDataSource,
  showSourceChoices,
  modelMeta: null,
  stationsMeta: null,
  modelDate: '2025-07-15',
  modelHour: '08',
  previousModelSelection: null,
  modelLiveCache: new Map(),
  modelRequestController: null,
  modelRequestSequence: 0,
  scenarioComparisonWarnings: new Set(),
  scenarioLoadFailed: false,
  scenarioData: null,
  scenario: null,
  baseTime: null,
  historyHour: null,
  fetchedAt: null,
  nextFetchAt: null,
  stale: false,
  staleReason: null,
  hasLoadedData: false,
  initialLoadFailed: false,
  refreshFailed: false,
  isLoading: false,
  booted: false,
  source: 'live',
  demoForecasts: false,
  risk: 'all',
  flowFilter: 'all',
  district: '',
  horizon: 'now',
  sortKey: 'h1',
  sortDir: 'desc',
  page: 1,
  selectedStationId: '',
  suggestions: [],
  activeSuggestion: -1,
  map: null,
  clusterer: null,
  infoOverlay: null,
  mapMetricMaximum: 0,
  markers: new Map(),
  districtOverlays: [],
  boundaryPolygons: new Map(),
  boundaryLines: [],
  boundaryLinePaths: [],
  boundaryHover: '',
  boundaryHighlight: [],
  boundaryHighlightKey: '',
  boundaryPointer: null,
  boundaryHoverFrame: 0,
  districtHitData: [],
  districtCenters: new Map(),
  districtMetrics: new Map(),
  mapStage: '',
  toastTimer: null,
  isDragging: false
};

let boundaryGeoJSON = null;
let boundaryDataPromise = null;
let boundaryMismatchSignature = '';

const elements = {
  baseTime: document.getElementById('baseTime'),
  dataMode: document.getElementById('dataMode'),
  dataFreshness: document.getElementById('dataFreshness'),
  scenarioBadge: document.getElementById('scenarioBadge'),
  refreshButton: document.getElementById('refreshButton'),
  refreshCountdown: document.getElementById('refreshCountdown'),
  search: document.getElementById('stationSearch'),
  suggestions: document.getElementById('searchSuggestions'),
  districtFilter: document.getElementById('districtFilter'),
  clearDistrict: document.getElementById('clearDistrict'),
  activeFilter: document.getElementById('activeFilter'),
  summaryScope: document.getElementById('summaryScope'),
  summaryGrid: document.getElementById('summaryGrid'),
  scenarioSummary: document.getElementById('scenarioSummary'),
  scenarioSpreadRatio: document.getElementById('scenarioSpreadRatio'),
  scenarioShortage: document.getElementById('scenarioShortage'),
  scenarioSummaryNote: document.getElementById('scenarioSummaryNote'),
  scenarioSettings: document.getElementById('scenarioSettings'),
  scenarioOptionControl: document.getElementById('scenarioOptionControl'),
  scenarioOptionSelect: document.getElementById('scenarioOptionSelect'),
  scenarioSlotSelect: document.getElementById('scenarioSlotSelect'),
  scenarioDate: document.getElementById('scenarioDate'),
  replaySettings: document.getElementById('replaySettings'),
  replayDateSelect: document.getElementById('replayDateSelect'),
  replayHourSelect: document.getElementById('replayHourSelect'),
  previousReplayHour: document.getElementById('previousReplayHour'),
  nextReplayHour: document.getElementById('nextReplayHour'),
  scenarioDeltaHeader: document.getElementById('scenarioDeltaHeader'),
  scenarioDeltaLabel: document.getElementById('scenarioDeltaLabel'),
  thresholdNote: document.getElementById('thresholdNote'),
  riskTable: document.querySelector('.risk-table'),
  demoDataNote: document.getElementById('demoDataNote'),
  dataError: document.getElementById('dataError'),
  retryLoad: document.getElementById('retryLoad'),
  riskRows: document.getElementById('riskRows'),
  resultCount: document.getElementById('resultCount'),
  tableEmpty: document.getElementById('tableEmpty'),
  pageStatus: document.getElementById('pageStatus'),
  previousPage: document.getElementById('previousPage'),
  nextPage: document.getElementById('nextPage'),
  exportCsv: document.getElementById('exportCsv'),
  mapTitle: document.getElementById('mapTitle'),
  mapStatus: document.getElementById('mapStatus'),
  forecastNote: document.getElementById('forecastNote'),
  toast: document.getElementById('toast'),
  resizeHandle: document.getElementById('resizeHandle'),
  dashboardLayout: document.getElementById('dashboardLayout')
};

function stableSeed(stationId) {
  let seed = 0;
  for (const character of String(stationId)) seed = (seed * 31 + character.charCodeAt(0)) >>> 0;
  return seed;
}

function stockValue(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function coordinateValue(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function flowValue(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function modelJsonUrl(path) {
  return `/model-data/${path}`;
}

async function fetchModelJson(path, signal) {
  const response = await fetch(modelJsonUrl(path), { cache: 'no-store', signal });
  if (!response.ok) throw new Error(`모델 데이터 요청 실패 (${response.status})`);
  return response.json();
}

function weekdayShort(date) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return ['일', '월', '화', '수', '목', '금', '토'][day];
}

function formatModelDate(date, dow = null) {
  return `${date}(${dow || weekdayShort(date)})`;
}

function syncModelControls() {
  const dates = state.modelMeta?.dates || [];
  elements.replayDateSelect.replaceChildren(
    ...dates.map((date) => new Option(formatModelDate(date), date))
  );
  elements.replayHourSelect.replaceChildren(
    ...Array.from({ length: 24 }, (_, hour) => {
      const value = String(hour).padStart(2, '0');
      return new Option(`${value}:00`, value);
    })
  );
  elements.replayDateSelect.value = state.modelDate;
  elements.replayHourSelect.value = state.modelHour;
  elements.replaySettings.hidden = state.dataSource !== 'model' || !state.modelMeta || Boolean(state.scenario);
  elements.scenarioDate.hidden = !state.scenario;
  if (state.scenario) {
    elements.scenarioDate.textContent = `기준일 ${formatModelDate(state.scenario.date, state.scenario.dow)}`;
  }
  elements.replayDateSelect.disabled = Boolean(state.scenario);
  elements.replayHourSelect.disabled = Boolean(state.scenario);
  const dateIndex = dates.indexOf(state.modelDate);
  const hourIndex = dateIndex * 24 + Number(state.modelHour);
  elements.previousReplayHour.disabled = Boolean(state.scenario) || hourIndex <= 0;
  elements.nextReplayHour.disabled = Boolean(state.scenario)
    || dateIndex < 0 || hourIndex >= dates.length * 24 - 1;
}

async function loadModelMetadata() {
  try {
    const [meta, stationsMeta] = await Promise.all([
      fetchModelJson('meta.json'),
      fetchModelJson('stations-meta.json')
    ]);
    if (!Array.isArray(meta.dates) || !meta.model?.tag || !stationsMeta) {
      throw new Error('모델 메타데이터 형식이 올바르지 않습니다.');
    }
    state.modelMeta = meta;
    state.stationsMeta = stationsMeta;
    state.modelDate = meta.date || meta.dates[0];
    syncModelControls();
  } catch (error) {
    console.warn('Model replay metadata could not be loaded:', error);
    if (state.dataSource === 'model') {
      showToast(error instanceof Error ? error.message : '모델 메타데이터를 불러오지 못했습니다.');
    }
  }
  syncScenarioControls();
  if (state.dataSource === 'model' && state.modelMeta && !state.hasLoadedData) {
    applyModelSelection(state.modelDate, state.modelHour);
  }
}

function scenarioKey(scenario, level, slot) {
  return `${scenario}|${level}|${String(slot).padStart(2, '0')}`;
}

async function loadScenarioData() {
  try {
    const index = await fetchModelJson('scenario/index.json');
    const items = index.items;
    if (!Array.isArray(items)) throw new Error('scenario/index.json has no items list');

    const scenarioOrder = ['heat', 'rain', 'snow', 'holiday', 'weekend'];
    const levelOrder = {
      heat: ['advisory', 'warning', 'severe'],
      rain: ['adv3h60', 'warn3h90', 'adv12h110', 'warn12h180'],
      snow: ['adv5', 'warn20'],
      holiday: ['on'],
      weekend: ['on']
    };
    const scenarios = scenarioOrder.map((id) => {
      const scenarioItems = items.filter((item) => item.scenario === id);
      const first = scenarioItems[0];
      return first ? {
        id,
        label: first.scenario_ko,
        options: levelOrder[id].flatMap((level) => {
          const item = scenarioItems.find((candidate) => candidate.level === level);
          return item ? [{ id: level, label: `${item.level_ko} · ${item.desc}` }] : [];
        })
      } : null;
    }).filter(Boolean);

    const summary = {};
    const itemsByKey = {};
    for (const item of items) {
      const key = scenarioKey(item.scenario, item.level, item.slot);
      itemsByKey[key] = item;
      summary[key] = {
        spreadRatio: item.width_ratio?.[0],
        widthRatio: item.width_ratio,
        shortBefore: item.short_rate_before,
        shortAfter: item.short_rate_after,
        note: item.desc,
        alertBefore: item.alert_3h_before,
        alertAfter: item.alert_3h_after
      };
    }

    state.scenarioData = {
      scenarios,
      slots: [
        { id: '07', label: '출근 7시' },
        { id: '15', label: '낮 15시' },
        { id: '18', label: '퇴근 18시' }
      ],
      summary,
      itemsByKey,
      frames: new Map(),
      meta: {
        baseDateLabel: '2025-07-15(화) · 모델 v15_film_final',
        isMock: false
      }
    };
  } catch (error) {
    state.scenarioData = null;
    console.warn('Model scenario index could not be loaded:', error);
  }
  syncScenarioControls();
}

function getScenarioDefinition(scenarioId) {
  return state.scenarioData?.scenarios?.find((scenario) => scenario.id === scenarioId) || null;
}

function getScenarioFrameKey(scenario = state.scenario) {
  if (!scenario) return '';
  return scenarioKey(scenario.id, scenario.option, scenario.slot);
}

async function loadScenarioFrame(scenario, signal) {
  const key = getScenarioFrameKey(scenario);
  const cached = state.scenarioData.frames.get(key);
  if (cached) return cached;
  const item = state.scenarioData.itemsByKey[key];
  if (!item) throw new Error(`시나리오 파일이 목록에 없습니다: ${key}`);
  const payload = await fetchModelJson(`scenario/${item.file}`, signal);
  if (!Array.isArray(payload.stations)) throw new Error(`시나리오 파일 형식이 올바르지 않습니다: ${item.file}`);
  const stations = {};
  for (const station of payload.stations) {
    stations[String(station.id)] = {
      stock0: station.stock,
      docks: station.docks,
      gu: station.gu,
      base: station.net_base,
      scn: station.net,
      stockBase: station.stock_pred_base,
      stockScn: station.stock_pred
    };
  }
  const frame = { date: payload.date, dow: payload.dow, stations };
  state.scenarioData.frames.set(key, frame);
  return frame;
}

function buildScenarioStations(frame, scenario = state.scenario) {
  if (!scenario || !frame?.stations) return [];
  const projectedInput = [];
  const frameByStationId = new Map();
  for (const [stationId, frameStation] of Object.entries(frame.stations)) {
    const meta = state.stationsMeta?.[stationId] || {};
    const lat = coordinateValue(meta.lat);
    const lon = coordinateValue(meta.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const deltas = scenario.view === 'base' ? frameStation.base : frameStation.scn;
    const predictedStock = scenario.view === 'base' ? frameStation.stockBase : frameStation.stockScn;
    const flow = { h1: deltas?.[0] ?? null, h2: deltas?.[1] ?? null, h3: deltas?.[2] ?? null };
    projectedInput.push({
      stationId,
      stationName: `${stationId}. ${meta.name || `${stationId}번 대여소`}`,
      gu: meta.gu || frameStation.gu || '',
      lat,
      lon,
      rackTotCnt: frameStation.docks ?? meta.docks,
      stock: {
        now: frameStation.stock0,
        h1: predictedStock?.[0],
        h2: predictedStock?.[1],
        h3: predictedStock?.[2]
      },
      flow,
      volume: {
        h1: Number.isFinite(flow.h1) ? Math.abs(flow.h1) : null,
        h2: Number.isFinite(flow.h2) ? Math.abs(flow.h2) : null,
        h3: Number.isFinite(flow.h3) ? Math.abs(flow.h3) : null
      }
    });
    frameByStationId.set(stationId, frameStation);
  }

  const projectedStations = toDashboardData(
    { stations: projectedInput },
    { allowDemoForecasts: false }
  ).stations;
  for (const station of projectedStations) {
    station.scenarioFrame = frameByStationId.get(station.stationId);
  }
  return projectedStations;
}

function syncScenarioControls() {
  document.querySelectorAll('[data-scenario-choice]').forEach((button) => {
    const choice = button.dataset.scenarioChoice;
    button.hidden = !state.showSourceChoices && (choice === 'baseline' || choice === 'replay');
    const isActive = state.scenario
      ? choice === state.scenario.id
      : choice === (state.dataSource === 'model' ? 'replay' : 'baseline');
    button.classList.toggle('active', isActive);
    if (choice === 'baseline') {
      button.disabled = false;
    } else if (choice === 'replay') {
      button.disabled = !state.modelMeta || !state.stationsMeta;
    } else {
      button.disabled = state.scenarioLoadFailed || !state.scenarioData || !state.modelMeta || !state.stationsMeta
        || !getScenarioDefinition(choice);
    }
  });

  const definition = state.scenario ? getScenarioDefinition(state.scenario.id) : null;
  const options = definition?.options || [];
  const slots = state.scenarioData?.slots || [];
  elements.scenarioSettings.hidden = !state.scenario;
  elements.scenarioOptionControl.hidden = !state.scenario || options.length <= 1;
  elements.scenarioOptionSelect.replaceChildren(
    ...options.map((option) => new Option(option.label, option.id))
  );
  elements.scenarioSlotSelect.replaceChildren(
    ...slots.map((slot) => new Option(slot.label, slot.id))
  );
  if (state.scenario) {
    elements.scenarioOptionSelect.value = state.scenario.option;
    elements.scenarioSlotSelect.value = state.scenario.slot;
  }
  document.querySelectorAll('[data-scenario-view]').forEach((button) => {
    button.classList.toggle('active', button.dataset.scenarioView === (state.scenario?.view || 'scn'));
  });
  syncModelControls();
}

function cancelModelRequest() {
  state.modelRequestSequence += 1;
  state.modelRequestController?.abort();
  state.modelRequestController = null;
}

async function getModelLivePayload(date, hour, signal) {
  const key = `${date}|${hour}`;
  if (state.modelLiveCache.has(key)) {
    const payload = state.modelLiveCache.get(key);
    state.modelLiveCache.delete(key);
    state.modelLiveCache.set(key, payload);
    return payload;
  }
  const payload = await fetchModelJson(`live/${date}/${hour}.json`, signal);
  state.modelLiveCache.set(key, payload);
  while (state.modelLiveCache.size > 3) {
    state.modelLiveCache.delete(state.modelLiveCache.keys().next().value);
  }
  return payload;
}

function setMapBounds(stations) {
  const withCoordinates = stations.filter((station) =>
    Number.isFinite(station.lat) && Number.isFinite(station.lon)
  );
  if (!state.map || !hasMapSdk() || !withCoordinates.length) return;
  const bounds = new kakao.maps.LatLngBounds();
  withCoordinates.forEach((station) => bounds.extend(new kakao.maps.LatLng(station.lat, station.lon)));
  state.map.setBounds(bounds, 40, 40, 40, 40);
}

async function applyModelSelection(date, hour, {
  refreshInfo = true,
  showMissingToast = false
} = {}) {
  if (!state.modelMeta || !state.stationsMeta) return;
  cancelModelRequest();
  const sequence = state.modelRequestSequence;
  const controller = new AbortController();
  state.modelRequestController = controller;
  const previousMapStatus = elements.mapStatus.textContent;
  elements.mapStatus.textContent = '모델 데이터를 불러오는 중';
  try {
    const payload = await getModelLivePayload(date, hour, controller.signal);
    const dashboardData = adaptModelLive(payload, state.stationsMeta);
    if (sequence !== state.modelRequestSequence) return;

    const enteringModelMode = state.dataSource !== 'model';
    state.dataSource = 'model';
    state.modelDate = date;
    state.modelHour = hour;
    state.liveStations = dashboardData.stations;
    state.scenario = null;
    state.previousModelSelection = null;
    state.demoForecasts = false;
    state.hasLoadedData = true;
    state.initialLoadFailed = false;
    state.refreshFailed = false;
    elements.dataError.hidden = true;
    state.allStations = state.liveStations;
    fillDistrictSelect();
    elements.districtFilter.value = state.district;
    syncScenarioControls();
    updateDataStatus();
    updateRefreshButton();
    if (refreshInfo) refreshStationInfo({ showMissingToast });
    renderScenarioSelection();
    if (enteringModelMode && !state.selectedStationId) setMapBounds(state.allStations);
  } catch (error) {
    if (sequence === state.modelRequestSequence
        && !(error instanceof Error && error.name === 'AbortError')) {
      showToast(error instanceof Error ? error.message : '모델 데이터를 불러오지 못했습니다.');
      syncScenarioControls();
    }
  } finally {
    if (sequence === state.modelRequestSequence) {
      state.modelRequestController = null;
      elements.mapStatus.textContent = previousMapStatus;
      updateScenarioMapStatus();
      if (!state.scenario && state.dataSource === 'model') {
        elements.mapStatus.textContent = `${state.liveStations.length.toLocaleString('ko-KR')}개 모델 대여소 데이터`;
      }
    }
  }
}

async function applyScenarioSelection(scenario, { refreshInfo = false } = {}) {
  if (!state.modelMeta || !state.stationsMeta || !state.scenarioData) return;
  cancelModelRequest();
  const sequence = state.modelRequestSequence;
  const controller = new AbortController();
  state.modelRequestController = controller;
  const previousMapStatus = elements.mapStatus.textContent;
  elements.mapStatus.textContent = '시나리오 데이터를 불러오는 중';
  try {
    const frame = await loadScenarioFrame(scenario, controller.signal);
    if (sequence !== state.modelRequestSequence) return;

    const enteringModelMode = state.dataSource !== 'model';
    if (!state.scenario) {
      state.previousModelSelection = { date: state.modelDate, hour: state.modelHour };
    }
    state.dataSource = 'model';
    state.scenario = { ...scenario, date: frame.date, dow: frame.dow };
    state.allStations = buildScenarioStations(frame, state.scenario);
    state.demoForecasts = false;
    state.hasLoadedData = true;
    state.initialLoadFailed = false;
    state.refreshFailed = false;
    elements.dataError.hidden = true;
    fillDistrictSelect();
    elements.districtFilter.value = state.district;
    syncScenarioControls();
    updateDataStatus();
    if (refreshInfo) refreshStationInfo({ showMissingToast: true });
    renderScenarioSelection();
    if (enteringModelMode && !state.selectedStationId) setMapBounds(state.allStations);
  } catch (error) {
    if (sequence === state.modelRequestSequence
        && !(error instanceof Error && error.name === 'AbortError')) {
      state.scenarioLoadFailed = true;
      console.warn('Model scenario file could not be loaded:', error);
      showToast(error instanceof Error ? error.message : '시나리오 데이터를 불러오지 못했습니다.');
      syncScenarioControls();
    }
  } finally {
    if (sequence === state.modelRequestSequence) {
      state.modelRequestController = null;
      elements.mapStatus.textContent = previousMapStatus;
      updateScenarioMapStatus();
      if (!state.scenario && state.dataSource === 'model') {
        elements.mapStatus.textContent = `${state.liveStations.length.toLocaleString('ko-KR')}개 모델 대여소 데이터`;
      }
    }
  }
}

function selectScenario(scenarioId) {
  if (scenarioId === 'baseline') {
    selectSeoulMode();
    return;
  }
  if (scenarioId === 'replay') {
    const leavingScenario = Boolean(state.scenario);
    const selection = state.scenario && state.previousModelSelection
      ? state.previousModelSelection
      : { date: state.modelDate, hour: state.modelHour };
    applyModelSelection(selection.date, selection.hour, {
      refreshInfo: true,
      showMissingToast: leavingScenario
    });
    return;
  }
  if (!state.scenarioData || !getScenarioDefinition(scenarioId)) return;
  if (state.scenario?.id === scenarioId) {
    selectScenario('replay');
    return;
  }

  const definition = getScenarioDefinition(scenarioId);
  const previousSlot = state.scenario?.slot;
  const slots = state.scenarioData.slots || [];
  const slot = slots.some((item) => item.id === previousSlot)
    ? previousSlot
    : slots[0]?.id || '';
  const scenario = {
    id: scenarioId,
    option: definition.options[0]?.id || '',
    slot,
    view: 'scn'
  };
  const item = state.scenarioData.itemsByKey[getScenarioFrameKey(scenario)];
  if (item) applyScenarioSelection(scenario, { refreshInfo: true });
}

function changeReplayHour(offset) {
  const dates = state.modelMeta?.dates || [];
  if (!dates.length) return;
  const currentDateIndex = dates.indexOf(state.modelDate);
  if (currentDateIndex < 0) return;
  const currentIndex = currentDateIndex * 24 + Number(state.modelHour);
  const nextIndex = Math.min(dates.length * 24 - 1, Math.max(0, currentIndex + offset));
  const date = dates[Math.floor(nextIndex / 24)];
  const hour = String(nextIndex % 24).padStart(2, '0');
  applyModelSelection(date, hour);
}

function selectSeoulMode() {
  const leavingScenario = Boolean(state.scenario);
  cancelModelRequest();
  state.dataSource = 'seoul';
  state.scenario = null;
  state.previousModelSelection = null;
  if (state.seoulStations.length) {
    state.liveStations = state.seoulStations;
    state.allStations = state.seoulStations;
    state.demoForecasts = config.demoForecasts
      && state.seoulStations.some((station) => station.forecastSource === 'demo');
    state.hasLoadedData = true;
    fillDistrictSelect();
    elements.districtFilter.value = state.district;
    syncScenarioControls();
    updateDataStatus();
    if (leavingScenario) refreshStationInfo({ showMissingToast: true });
    renderScenarioSelection();
    elements.mapStatus.textContent = `${state.seoulStations.length.toLocaleString('ko-KR')}개 대여소 데이터`;
    return;
  }
  state.liveStations = [];
  state.allStations = [];
  state.hasLoadedData = false;
  state.demoForecasts = false;
  syncScenarioControls();
  updateDataStatus();
  elements.dataMode.textContent = '연결 중';
  elements.baseTime.textContent = '서울 API 데이터 불러오는 중';
  elements.dataFreshness.textContent = '조회 중';
  elements.mapStatus.textContent = '서울 API 데이터 불러오는 중';
  renderDashboard();
  loadData({ force: true, showMissingToast: leavingScenario });
}

function renderScenarioSelection() {
  state.allStations = state.scenario
    ? buildScenarioStations(state.scenarioData?.frames.get(getScenarioFrameKey()), state.scenario)
    : state.liveStations;
  syncScenarioControls();
  updateDataStatus();
  updateRefreshButton();
  renderListForCriteriaChange();
  updateScenarioMapStatus();
}

function updateScenarioMapStatus() {
  if (!state.scenario) return;
  elements.mapStatus.textContent = `시나리오 ${state.allStations.length.toLocaleString('ko-KR')}곳 표시`;
}

function seededUnit(seed, intervalIndex, salt) {
  let value = (seed ^ Math.imul(intervalIndex + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b)) >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  value = (value ^ (value >>> 16)) >>> 0;
  return value / 0x100000000;
}

function makeDemoFlow(stationId, rackTotCnt, stockNow) {
  const seed = stableSeed(stationId);
  const rackScale = Math.max(0, rackTotCnt);
  const flow = {};
  const volume = {};
  const intervals = ['h1', 'h2', 'h3'];
  intervals.forEach((key, index) => {
    const intervalSeed = (seed + Math.round(stockNow || 0)) >>> 0;
    const sizeRatio = 0.1 + seededUnit(intervalSeed, index, 1) * 0.5;
    const variation = 0.8 + seededUnit(intervalSeed, index, 2) * 0.4;
    const intervalVolume = Math.round(rackScale * sizeRatio * variation);
    const rentalShare = 0.2 + seededUnit(intervalSeed, index, 3) * 0.6;
    const rentals = Math.round(intervalVolume * rentalShare);
    volume[key] = intervalVolume;
    flow[key] = intervalVolume - 2 * rentals;
  });
  return { flow, volume };
}

function warnInvalidFlowData(stations) {
  const invalidStations = stations.filter((station) =>
    ['h1', 'h2', 'h3'].some((key) => {
      const flow = station.flow[key];
      const volume = station.volume[key];
      if (flow === null || volume === null) return false;
      return volume < 0
        || Math.abs(flow) > volume
        || Math.abs(flow) % 2 !== volume % 2;
    })
  );
  if (invalidStations.length) {
    console.warn('Flow/volume contract violation:', invalidStations.map((station) => station.stationId));
  }
}

function modelStatusLabel(stock, docks) {
  const status = inventoryStatus(stock, docks);
  return status === 'shortage' ? '부족'
    : status === 'surplus' ? '과잉'
      : status === 'normal' ? '기준 내' : null;
}

function adaptModelLive(payload, stationsMeta) {
  if (!Array.isArray(payload.stations)) throw new Error('모델 live 파일 형식이 올바르지 않습니다.');
  let coordinateMissing = 0;
  let currentStatusMismatches = 0;
  let forecastStatusMismatches = 0;
  const stations = [];
  for (const raw of payload.stations || []) {
    const id = String(raw.id);
    const meta = stationsMeta[id] || {};
    const lat = coordinateValue(meta.lat);
    const lon = coordinateValue(meta.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      coordinateMissing += 1;
      continue;
    }

    const name = meta.name || `${id}번 대여소`;
    const net = Array.isArray(raw.net) ? raw.net : [];
    const stockPred = Array.isArray(raw.stock_pred) ? raw.stock_pred : [];
    const capacity = meta.docks;
    if (raw.status !== modelStatusLabel(raw.stock, capacity)) currentStatusMismatches += 1;
    for (let index = 0; index < 3; index += 1) {
      if (raw.status_pred?.[index] !== modelStatusLabel(stockPred[index], capacity)) {
        forecastStatusMismatches += 1;
      }
    }
    stations.push({
      stationId: id,
      stationName: `${id}. ${name}`,
      gu: meta.gu || raw.gu || '',
      lat,
      lon,
      rackTotCnt: capacity,
      stock: {
        now: raw.stock,
        h1: stockPred[0],
        h2: stockPred[1],
        h3: stockPred[2]
      },
      flow: { h1: net[0], h2: net[1], h3: net[2] },
      volume: {
        h1: Number.isFinite(net[0]) ? Math.abs(net[0]) : null,
        h2: Number.isFinite(net[1]) ? Math.abs(net[1]) : null,
        h3: Number.isFinite(net[2]) ? Math.abs(net[2]) : null
      },
      extra: {
        status: raw.status,
        status_pred: raw.status_pred,
        alert_3h: raw.alert_3h,
        p_short: raw.p_short,
        p_over: raw.p_over,
        stock_range80: raw.stock_range80,
        stock_missing: raw.stock_missing
      }
    });
  }

  console.info('Model status comparison:', {
    currentMismatches: currentStatusMismatches,
    forecastMismatches: forecastStatusMismatches
  });
  console.info(`Model stations excluded for missing coordinates: ${coordinateMissing}`);
  const time = String(payload.time || '00:00').slice(0, 2);
  return toDashboardData({
    baseTime: `${payload.date}T${time}:00:00+09:00`,
    source: 'model',
    stations
  }, { allowDemoForecasts: false });
}

function toDashboardData(payload, { allowDemoForecasts = true } = {}) {
  const rawStations = Array.isArray(payload.stations) ? payload.stations : [];
  const stations = rawStations.map((raw) => {
    const rawStock = raw.stock || {};
    const rawFlow = raw.flow || {};
    const rawVolume = raw.volume || {};
    const stationId = String(raw.stationId ?? raw.id ?? '');
    const stationName = String(raw.stationName ?? raw.name ?? '이름 없는 대여소');
    const rackValue = Number(raw.rackTotCnt ?? raw.rackCount);
    const rackTotCnt = Number.isFinite(rackValue) ? rackValue : 0;
    const stockNow = stockValue(rawStock.now ?? raw.bikeCount);
    let generatedForecast = false;
    const flow = {
      now: null,
      h1: flowValue(rawFlow.h1),
      h2: flowValue(rawFlow.h2),
      h3: flowValue(rawFlow.h3)
    };
    const volume = {
      now: null,
      h1: flowValue(rawVolume.h1),
      h2: flowValue(rawVolume.h2),
      h3: flowValue(rawVolume.h3)
    };
    if (config.demoForecasts && allowDemoForecasts) {
      const missingIntervals = ['h1', 'h2', 'h3'].some((key) => flow[key] === null && volume[key] === null);
      if (missingIntervals) {
        const demo = makeDemoFlow(stationId, rackTotCnt, stockNow);
        for (const key of ['h1', 'h2', 'h3']) {
          if (flow[key] === null && volume[key] === null) {
            flow[key] = demo.flow[key];
            volume[key] = demo.volume[key];
          }
        }
        generatedForecast = true;
      }
    }

    const stock = {
      now: stockNow,
      delta1h: Number.isInteger(rawStock.delta1h) ? rawStock.delta1h : null
    };
    let previousStock = stockNow;
    for (const key of ['h1', 'h2', 'h3']) {
      const suppliedStock = stockValue(rawStock[key]);
      const calculatedStock = previousStock === null || flow[key] === null
        ? null
        : Math.max(0, previousStock + flow[key]);
      stock[key] = suppliedStock ?? calculatedStock;
      previousStock = stock[key];
    }

    return {
      stationId,
      stationName,
      gu: String(raw.gu ?? raw.district ?? ''),
      lat: coordinateValue(raw.lat ?? raw.latitude),
      lon: coordinateValue(raw.lon ?? raw.longitude),
      rackTotCnt,
      stock,
      flow,
      volume,
      forecastSource: generatedForecast ? 'demo' : 'model',
      extra: raw.extra || {}
    };
  }).filter((station) => station.stationId);
  if (config.demoForecasts && allowDemoForecasts) warnInvalidFlowData(stations);

  return {
    baseTime: payload.baseTime || (payload.fetchedAt ? new Date(payload.fetchedAt * 1000).toISOString() : new Date().toISOString()),
    historyHour: typeof payload.history_hour === 'string' ? payload.history_hour : null,
    fetchedAt: Number.isFinite(payload.fetchedAt) ? payload.fetchedAt : Date.now() / 1000,
    nextFetchAt: Number.isFinite(payload.nextFetchAt)
      ? payload.nextFetchAt
      : (Number.isFinite(payload.fetchedAt) ? payload.fetchedAt : Date.now() / 1000) + config.refreshIntervalMs / 1000,
    source: payload.source || 'live',
    stale: payload.stale === true,
    staleReason: payload.staleReason || null,
    stations
  };
}

function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '시각 정보 없음';
  return new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
}

function filteredStations() {
  const query = elements.search.value.trim().toLocaleLowerCase('ko-KR');
  return state.allStations.filter((station) => {
    const districtMatch = !state.district || station.gu === state.district;
    const searchMatch = !query
      || `${station.stationName} ${station.stationId} ${station.gu}`.toLocaleLowerCase('ko-KR').includes(query);
    return districtMatch && searchMatch;
  });
}

function filteredTableStations() {
  return filteredStations().filter((station) => {
    return stationMatchesFlowFilter(station);
  });
}

function stationMatchesFlowFilter(station) {
  if (state.flowFilter === 'all') return true;
  return ['h1', 'h2', 'h3'].some((key) => state.flowFilter === 'out'
    ? station.flow[key] < 0
    : station.flow[key] > 0);
}

function stationsForSummary() {
  return state.allStations.filter((station) => !state.district || station.gu === state.district);
}

function compareStationNames(left, right) {
  return left.stationName.localeCompare(right.stationName, 'ko-KR', { numeric: true });
}

function sortedRows() {
  const rows = filteredTableStations();
  rows.sort((left, right) => {
    const nameOrder = compareStationNames(left, right);
    if (state.sortKey === 'stationName') return state.sortDir === 'asc' ? nameOrder : -nameOrder;
    const leftRaw = state.sortKey === 'now' ? left.stock.now : left.flow[state.sortKey];
    const rightRaw = state.sortKey === 'now' ? right.stock.now : right.flow[state.sortKey];
    const leftValue = Number.isFinite(leftRaw)
      && (state.sortKey === 'now' || state.flowFilter === 'all'
        || (state.flowFilter === 'out' ? leftRaw < 0 : leftRaw > 0))
      ? state.sortKey === 'now' ? leftRaw : Math.abs(leftRaw)
      : null;
    const rightValue = Number.isFinite(rightRaw)
      && (state.sortKey === 'now' || state.flowFilter === 'all'
        || (state.flowFilter === 'out' ? rightRaw < 0 : rightRaw > 0))
      ? state.sortKey === 'now' ? rightRaw : Math.abs(rightRaw)
      : null;
    if ((leftValue === null) !== (rightValue === null)) return leftValue === null ? 1 : -1;
    if (leftValue === null) return nameOrder;
    const byUnits = state.sortDir === 'desc' ? rightValue - leftValue : leftValue - rightValue;
    return byUnits || nameOrder;
  });
  return rows;
}

function sortedCsvRows() {
  return sortedRows();
}

function updateSortHeaders() {
  document.querySelectorAll('[data-sort]').forEach((button) => {
    const active = button.dataset.sort === state.sortKey;
    const th = button.closest('th');
    th.setAttribute('aria-sort', active ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
    button.querySelectorAll('[data-sort-direction]').forEach((indicator) => {
      const isCurrentDirection = indicator.dataset.sortDirection === state.sortDir;
      indicator.classList.toggle('active', active && isCurrentDirection);
    });
  });
  const sortSummary = document.getElementById('sortSummary');
  if (!sortSummary) return;
  if (state.sortKey === 'stationName') {
    sortSummary.textContent = `정렬: 대여소명 ${state.sortDir === 'asc' ? '가나다순' : '역순'}`;
    return;
  }
  const label = state.sortKey === 'now' ? '현재 재고' : `+${state.sortKey.slice(1)}h`;
  const measure = state.sortKey === 'now'
    ? '재고'
    : state.flowFilter === 'all' ? '순증감 절대값' : state.flowFilter === 'out' ? '감소량' : '증가량';
  const unit = state.sortKey === 'now' ? '대' : '대/시간';
  sortSummary.textContent = `정렬: ${label} · ${measure} ${state.sortDir === 'desc' ? '큰 순' : '작은 순'} (단위: ${unit})`;
}

function sortBy(key) {
  if (state.sortKey === key) {
    state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
  } else {
    state.sortKey = key;
    state.sortDir = key === 'stationName' ? 'asc' : 'desc';
  }
  renderListForCriteriaChange(() => renderRows());
}

function renderListForCriteriaChange(render = renderDashboard) {
  const selectedId = state.selectedStationId;
  const rows = sortedRows();
  const selectedIndex = selectedId
    ? rows.findIndex((station) => station.stationId === selectedId)
    : -1;

  if (selectedIndex >= 0) {
    state.page = Math.floor(selectedIndex / config.pageSize) + 1;
  } else {
    if (selectedId) clearSelection();
    state.page = 1;
  }

  render();
  requestAnimationFrame(() => {
    const container = document.getElementById('tableScroll');
    if (!container) return;
    if (selectedIndex >= 0 && state.selectedStationId === selectedId) {
      centerSelectedRow(selectedId, 'map');
    } else {
      container.scrollTop = 0;
    }
  });
}

function updateDataStatus() {
  if (state.dataSource === 'model') {
    const date = state.scenario?.date || state.modelDate;
    const dow = state.scenario?.dow || weekdayShort(date);
    const hour = state.scenario?.slot || state.modelHour;
    const scenarioLabel = state.scenario
      ? ` · ${getScenarioDefinition(state.scenario.id)?.label || state.scenario.id} 시나리오`
      : '';
    elements.dataMode.hidden = false;
    elements.dataMode.textContent = '모델 데이터 ·';
    elements.dataMode.classList.remove('demo');
    elements.baseTime.hidden = false;
    elements.baseTime.textContent = `${formatModelDate(date, dow)} ${hour}:00 기준 · 과거 데이터 재현`;
    elements.dataFreshness.hidden = true;
    elements.scenarioBadge.hidden = !state.scenario;
    elements.scenarioBadge.textContent = scenarioLabel.trim();
    elements.forecastNote.textContent = '예측: 모델 연동';
    elements.forecastNote.classList.remove('forecast-note');
    elements.demoDataNote.hidden = true;
    updateRefreshButton();
    return;
  }
  elements.dataMode.hidden = false;
  elements.baseTime.hidden = false;
  elements.dataFreshness.hidden = false;
  elements.scenarioBadge.hidden = true;
  elements.refreshButton.hidden = false;
  const demo = state.demoForecasts;
  elements.dataMode.textContent = state.source === 'sample' ? '샘플 재고' : '실시간 재고';
  elements.dataMode.classList.toggle('demo', demo || state.source === 'sample');
  elements.forecastNote.textContent = demo ? '예측: 데모 시뮬레이션' : '예측: 모델 연동';
  elements.forecastNote.classList.toggle('forecast-note', demo);
  elements.demoDataNote.hidden = !config.demoForecasts;
  updateDataAge();
}

function showInitialLoadFailure() {
  state.initialLoadFailed = true;
  elements.dataMode.textContent = '연결 오류';
  elements.dataMode.classList.add('demo');
  elements.dataFreshness.textContent = '갱신 실패';
  elements.dataFreshness.className = 'freshness-chip old';
  elements.dataFreshness.title = '데이터를 불러오지 못했습니다.';
  elements.dataError.hidden = false;
  elements.retryLoad.disabled = false;
  elements.resultCount.textContent = '데이터를 불러오지 못했습니다';
  elements.tableEmpty.textContent = '데이터를 불러오지 못했습니다';
  elements.tableEmpty.hidden = false;
  renderDashboard();
  if (state.map) elements.mapStatus.textContent = '데이터를 불러오지 못했습니다';
}

function updateDataAge() {
  if (state.dataSource === 'model') return;
  if (!Number.isFinite(state.fetchedAt)) return;
  if (state.refreshFailed) {
    const lastDataTime = formatTime(state.fetchedAt * 1000);
    elements.dataFreshness.textContent = `갱신 실패 · 마지막 데이터 ${lastDataTime}`;
    elements.dataFreshness.className = 'freshness-chip old';
    elements.dataFreshness.title = '갱신에 실패했습니다. 마지막으로 성공한 데이터를 표시 중입니다.';
    return;
  }
  const ageSeconds = Math.max(0, Math.floor(Date.now() / 1000 - state.fetchedAt));
  const ageLabel = ageSeconds < 60 ? '방금' : `${Math.floor(ageSeconds / 60)}분 전`;
  const old = state.stale || ageSeconds > 600;
  const delayed = !old && ageSeconds > 300;
  const status = old ? '오래된 데이터' : delayed ? '지연' : '최신';
  const className = old ? 'old' : delayed ? 'delayed' : 'latest';
  const staleReasonText = state.staleReason === 'quota'
    ? '일일 호출 한도 소진으로 저장된 데이터를 표시 중입니다'
    : state.staleReason === 'error'
      ? '원천 데이터 조회 실패로 저장된 데이터를 표시 중입니다'
      : '저장된 데이터를 표시 중입니다';
  const tooltip = state.stale
    ? staleReasonText
    : '서울시 원천 데이터는 최대 약 5분 늦게 반영될 수 있습니다.';
  elements.baseTime.textContent = `${formatTime(state.fetchedAt * 1000)} 기준 · ${ageLabel}`;
  elements.baseTime.title = tooltip;
  elements.dataFreshness.textContent = status;
  elements.dataFreshness.className = `freshness-chip ${className}`;
  elements.dataFreshness.title = tooltip;
}

function updateRefreshButton() {
  elements.refreshButton.hidden = state.dataSource === 'model' || Boolean(state.scenario);
  if (elements.refreshButton.hidden) return;
  const remaining = Number.isFinite(state.nextFetchAt)
    ? Math.max(0, Math.ceil(state.nextFetchAt - Date.now() / 1000))
    : 0;
  const retryAvailable = state.initialLoadFailed || state.refreshFailed;
  elements.refreshButton.title = retryAvailable ? '다시 시도' : '데이터 새로고침';
  elements.refreshButton.setAttribute('aria-label', retryAvailable ? '다시 시도' : '데이터 새로고침');
  elements.refreshButton.disabled = state.isLoading || remaining > 0 && !retryAvailable;
  elements.refreshCountdown.textContent = state.isLoading
    ? '조회 중'
    : retryAvailable
      ? '다시 시도'
      : remaining > 0
        ? `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')} 후 가능`
        : '새로고침';
}

function fillDistrictSelect() {
  const districts = [...new Set(state.allStations.map((station) => station.gu).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'ko-KR'));
  elements.districtFilter.replaceChildren(new Option('전체 자치구', ''));
  for (const district of districts) elements.districtFilter.add(new Option(district, district));
}

function updateFilterSummary() {
  const scopeStations = stationsForSummary();
  const totalCount = scopeStations.length;
  if (state.scenario) {
    const key = getScenarioFrameKey();
    const summary = state.scenarioData?.summary?.[key];
    const scenarioDefinition = getScenarioDefinition(state.scenario.id);
    const slot = state.scenarioData?.slots?.find((item) => item.id === state.scenario.slot);
    elements.summaryGrid.hidden = true;
    elements.scenarioSummary.hidden = false;
    elements.summaryScope.textContent = `${scenarioDefinition?.label || state.scenario.id} · ${slot?.label || state.scenario.slot}`;
    const horizonIndex = state.horizon === 'now' ? 0 : Number(state.horizon.slice(1)) - 1;
    const spreadRatio = summary?.widthRatio?.[horizonIndex] ?? summary?.spreadRatio;
    elements.scenarioSpreadRatio.textContent = Number.isFinite(spreadRatio)
      ? spreadRatio.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : '-';
    const beforeRate = scenarioShortageRate(state.allStations, 'base', state.horizon);
    const afterRate = scenarioShortageRate(state.allStations, 'scn', state.horizon);
    const before = Number.isFinite(beforeRate)
      ? `${beforeRate.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`
      : '-';
    const after = Number.isFinite(afterRate)
      ? `${afterRate.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`
      : '-';
    const beforeValue = document.createElement('span');
    beforeValue.className = 'scenario-summary-before';
    beforeValue.textContent = before;
    const arrow = document.createElement('span');
    arrow.className = 'scenario-summary-arrow';
    arrow.textContent = '→';
    const afterValue = document.createElement('strong');
    afterValue.className = 'scenario-summary-after';
    afterValue.textContent = after;
    elements.scenarioShortage.replaceChildren(beforeValue, arrow, afterValue);
    const comparisonKey = `${key}|${state.horizon}`;
    const expectedBefore = summary?.shortBefore?.[horizonIndex];
    const expectedAfter = summary?.shortAfter?.[horizonIndex];
    if (!state.scenarioComparisonWarnings.has(comparisonKey)
        && ((Number.isFinite(beforeRate) && Number.isFinite(expectedBefore)
          && Math.abs(beforeRate - expectedBefore * 100) > 0.5)
        || (Number.isFinite(afterRate) && Number.isFinite(expectedAfter)
          && Math.abs(afterRate - expectedAfter * 100) > 0.5))) {
      console.warn('Scenario shortage-rate comparison exceeds 0.5 percentage points:', comparisonKey);
      state.scenarioComparisonWarnings.add(comparisonKey);
    }
    document.getElementById('scenarioShortageLabel').textContent =
      `부족 대여소 비율 (${state.horizon === 'now' ? '현재' : `+${state.horizon.slice(1)}h`})`;
    elements.scenarioSummaryNote.textContent = summary?.note || '';
    elements.scenarioSummaryNote.hidden = !summary?.note;
    return;
  }
  elements.summaryGrid.hidden = false;
  elements.scenarioSummary.hidden = true;
  elements.summaryScope.textContent = state.district || '서울 전체';
  for (const { key } of horizons) {
    const cell = document.querySelector(`[data-summary="${key}"]`);
    const count = cell.querySelector('.summary-count');
    const units = cell.querySelector('.summary-units');
    count.replaceChildren();
    units.replaceChildren();
    if (state.initialLoadFailed) {
      count.append(textNode('span', '—'));
      units.append(textNode('span', '데이터 조회 실패'));
      continue;
    }
    const appendAmount = (parent, label, value, tone = 'neutral') => {
      const line = document.createElement('span');
      line.className = `metric-summary-line ${tone}`;
      if (label) line.append(textNode('span', label));
      const formatted = !Number.isFinite(value) ? '—'
        : tone === 'shortage' ? `−${Math.abs(value).toLocaleString('ko-KR')}`
          : tone === 'surplus' ? `+${Math.abs(value).toLocaleString('ko-KR')}`
            : value.toLocaleString('ko-KR');
      const amount = textNode('span', formatted);
      amount.className = 'metric-summary-number';
      line.append(amount);
      line.append(textNode('small', '(대)'));
      parent.append(line);
      return line;
    };
    const appendCountLine = (label, countValue, tone, denominator = totalCount) => {
      const line = document.createElement('span');
      line.className = `metric-summary-line count-line ${tone}`;
      line.append(
        textNode('span', label),
        textNode('strong', countValue.toLocaleString('ko-KR')),
        textNode('span', `/ ${denominator.toLocaleString('ko-KR')}`),
        textNode('small', '(곳)')
      );
      count.append(line);
      return line;
    };
    const inventoryStatuses = scopeStations
      .map((station) => inventoryStatus(station.stock[key], station.rackTotCnt))
      .filter(Boolean);
    appendCountLine('부족', inventoryStatuses.filter((status) => status === 'shortage').length, 'shortage', inventoryStatuses.length);
    appendCountLine('과잉', inventoryStatuses.filter((status) => status === 'surplus').length, 'surplus', inventoryStatuses.length);

    if (key === 'now') {
      const stocks = scopeStations.map((station) => station.stock.now).filter(Number.isFinite);
      const totalStock = stocks.reduce((sum, stock) => sum + stock, 0);
      appendAmount(count, '재고 합계', totalStock);
      units.append(
        textNode('span', '대여소 평균 '),
        textNode('span', stocks.length
          ? (totalStock / stocks.length).toLocaleString('ko-KR', { maximumFractionDigits: 1 })
          : '—'),
        textNode('small', '(대)')
      );
      cell.title = `${stocks.length.toLocaleString('ko-KR')}개 대여소의 현재 재고 집계`;
      continue;
    }

    const flows = scopeStations.map((station) => station.flow[key]).filter(Number.isFinite);
    const decreases = flows.filter((flow) => flow < 0);
    const increases = flows.filter((flow) => flow > 0);
    const decreaseTotal = decreases.reduce((sum, flow) => sum + flow, 0);
    const increaseTotal = increases.reduce((sum, flow) => sum + flow, 0);
    const net = flows.reduce((sum, flow) => sum + flow, 0);
    if (state.flowFilter !== 'in') appendCountLine('감소', decreases.length, 'shortage');
    if (state.flowFilter !== 'out') appendCountLine('증가', increases.length, 'surplus');
    if (state.flowFilter === 'out') {
      appendAmount(units, '합계', decreaseTotal, 'shortage');
    } else if (state.flowFilter === 'in') {
      appendAmount(units, '합계', increaseTotal, 'surplus');
    } else {
      appendAmount(units, '순합계', net, net < 0 ? 'shortage' : net > 0 ? 'surplus' : 'neutral');
    }
    cell.title = `감소 ${decreases.length.toLocaleString('ko-KR')}곳, 증가 ${increases.length.toLocaleString('ko-KR')}곳 · 감소 합계 ${decreaseTotal.toLocaleString('ko-KR')}대 · 증가 합계 ${increaseTotal.toLocaleString('ko-KR')}대`;
  }
}

function flowDirectionForHorizon(horizon) {
  return horizon === 'h1' ? '현재→1시간 뒤'
    : horizon === 'h2' ? '1→2시간 뒤'
      : horizon === 'h3' ? '2→3시간 뒤' : '현재';
}

function createStockCell(station, horizon) {
  const cell = document.createElement('td');
  const flow = station.flow[horizon];
  const stock = station.stock[horizon];
  const direction = flowDirectionForHorizon(horizon);
  const formatNumber = (value) => Number.isFinite(value) ? value.toLocaleString('ko-KR') : '—';
  const overCapacity = Number.isFinite(stock) && stock > station.rackTotCnt;
  const statusValue = inventoryStatus(stock, station.rackTotCnt);
  const statusLabel = inventoryStatusLabel(statusValue);
  const flowDescription = !Number.isFinite(flow) ? '순증감 예측값 없음'
    : flow > 0 ? `반납이 대여보다 ${flow.toLocaleString('ko-KR')}대 많을 것으로 예측`
      : flow < 0 ? `반납이 대여보다 ${Math.abs(flow).toLocaleString('ko-KR')}대 적을 것으로 예측`
        : '반납과 대여가 같을 것으로 예측';
  const description = horizon === 'now'
    ? `현재 재고 ${formatNumber(stock)}대 / 거치대 ${formatNumber(station.rackTotCnt)}대`
    : `${direction} 동안 ${flowDescription} · 예상 재고 ${formatNumber(stock)}대 / 거치대 ${formatNumber(station.rackTotCnt)}대`;
  const ratio = Number.isFinite(stock) && Number.isFinite(station.rackTotCnt) && station.rackTotCnt > 0
    ? stock / station.rackTotCnt * 100
    : null;
  const rateDescription = Number.isFinite(ratio) ? ` · 재고율 ${ratio.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}% · ${statusLabel}` : ` · ${statusLabel}`;
  const fullDescription = `${overCapacity ? `${description} · 재고가 거치대 수를 초과했습니다` : description}${rateDescription}`;
  cell.title = fullDescription;
  cell.setAttribute('aria-label', fullDescription);

  const wrapper = document.createElement('div');
  wrapper.className = 'stock-cell';
  const primaryText = horizon === 'now'
    ? formatNumber(stock)
    : Number.isFinite(flow) ? flow > 0 ? `+${flow.toLocaleString('ko-KR')}` : flow < 0 ? `−${Math.abs(flow).toLocaleString('ko-KR')}` : '0' : '—';
  const status = textNode('span', primaryText);
  status.className = `stock-primary ${horizon === 'now'
    ? statusValue === 'normal' ? 'neutral' : statusValue || 'neutral'
    : flow < 0 ? 'shortage' : flow > 0 ? 'surplus' : 'neutral'}`;

  const details = document.createElement('span');
  details.className = 'stock-details';
  const stockValueNode = textNode('span', Number.isFinite(stock) ? stock.toLocaleString('ko-KR') : '—');
  stockValueNode.className = 'stock-value';
  const divider = textNode('span', `/ ${station.rackTotCnt.toLocaleString('ko-KR')}`);
  divider.className = 'stock-capacity';
  const unit = textNode('span', '(대)');
  unit.className = 'stock-unit';
  if (horizon !== 'now') details.append(stockValueNode);
  details.append(divider, unit);
  const statusNote = textNode('span', statusLabel);
  statusNote.className = `stock-status ${statusValue || 'unknown'}`;
  wrapper.append(status, details, statusNote);
  cell.append(wrapper);
  return cell;
}

function createScenarioDeltaCell(station) {
  const cell = document.createElement('td');
  const frame = station.scenarioFrame;
  const index = state.horizon === 'now' ? -1 : Number(state.horizon.slice(1)) - 1;
  const value = index < 0
    ? 0
    : frame && Number.isFinite(frame.scn?.[index]) && Number.isFinite(frame.base?.[index])
      ? frame.scn[index] - frame.base[index]
      : null;
  const formatted = Number.isFinite(value)
    ? value === 0 ? '0' : `${value > 0 ? '+' : '−'}${Math.abs(value).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}`
    : '—';
  const wrapper = document.createElement('div');
  wrapper.className = 'stock-cell';
  const amount = textNode('span', formatted);
  amount.className = `stock-primary ${value < 0 ? 'shortage' : value > 0 ? 'surplus' : 'neutral'}`;
  wrapper.append(amount, textNode('span', '대'));
  cell.append(wrapper);
  cell.title = '시나리오 순증감 − 평소 순증감';
  return cell;
}

function centerSelectedRow(stationId, source) {
  const container = document.getElementById('tableScroll');
  const row = container?.querySelector(`[data-station-id="${CSS.escape(stationId)}"]`);
  if (!container || !row) return;

  const containerRect = container.getBoundingClientRect();
  const headerHeight = container.querySelector('thead')?.getBoundingClientRect().height || 0;
  const visibleTop = containerRect.top + container.clientTop + headerHeight;
  const visibleBottom = containerRect.top + container.clientTop + container.clientHeight;
  const rowRect = row.getBoundingClientRect();
  if (source === 'row' && rowRect.top >= visibleTop && rowRect.bottom <= visibleBottom) return;

  const visibleCenter = visibleTop + (visibleBottom - visibleTop) / 2;
  const rowCenter = rowRect.top + rowRect.height / 2;
  const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
  const scrollTop = Math.min(maxScrollTop, Math.max(0, container.scrollTop + rowCenter - visibleCenter));
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    container.scrollTop = scrollTop;
  } else {
    container.scrollTo({ top: scrollTop, behavior: 'smooth' });
  }
}

function selectStation(station, options = {}) {
  const { focusMap = true, openInfo = true, marker: suppliedMarker = null, source = 'map' } = options;
  if (state.district && state.district !== station.gu) {
    state.district = station.gu;
    elements.districtFilter.value = station.gu;
    updateBoundaryStyles();
  }
  state.selectedStationId = station.stationId;
  syncSelectedMarker();
  state.page = Math.max(1, Math.ceil((sortedRows().findIndex((item) => item.stationId === station.stationId) + 1) / config.pageSize));
  renderDashboard();
  renderSelectedStation(station);

  const canShowOnMap = Boolean(state.map && hasMapSdk()
    && Number.isFinite(station.lat) && Number.isFinite(station.lon));
  if (focusMap && canShowOnMap) {
    const position = new kakao.maps.LatLng(station.lat, station.lon);
    state.map.setLevel(5);
    state.map.panTo(position);
    document.getElementById('mapTitle').textContent = `${station.gu} · ${station.stationName}`;
  }
  if (openInfo && canShowOnMap) {
    const marker = suppliedMarker || getMarker(station);
    marker.setMap(state.map);
    openStationInfo(station, marker);
  }
  requestAnimationFrame(() => centerSelectedRow(station.stationId, source));
}

function renderSelectedStation(station) {
  const content = document.createElement('div');
  content.className = 'map-info';
  content.addEventListener('click', (event) => {
    event.stopPropagation();
    if (hasMapSdk() && typeof kakao.maps.event?.preventMap === 'function') kakao.maps.event.preventMap();
  });
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'map-info-close';
  closeButton.setAttribute('aria-label', '닫기');
  closeButton.textContent = '×';
  closeButton.addEventListener('click', (event) => {
    event.stopPropagation();
    if (hasMapSdk() && typeof kakao.maps.event?.preventMap === 'function') kakao.maps.event.preventMap();
    clearSelection();
  });
  content.append(closeButton, textNode('strong', station.stationName));
  const district = textNode('span', station.gu || '자치구 미상');
  district.className = 'map-info-district';
  content.append(district);

  if (state.horizon === 'now') {
    const current = textNode('span', `현재 재고 ${formatStock(station.stock.now)} / 거치대 ${formatStock(station.rackTotCnt)} (대)`);
    current.className = 'map-info-current';
    content.append(current);
    const currentStatus = inventoryStatus(station.stock.now, station.rackTotCnt);
    const ratio = Number.isFinite(station.stock.now) && Number.isFinite(station.rackTotCnt) && station.rackTotCnt > 0
      ? station.stock.now / station.rackTotCnt * 100
      : null;
    const statusText = Number.isFinite(ratio)
      ? `현재 재고율 ${ratio.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}% · ${inventoryStatusLabel(currentStatus)}`
      : inventoryStatusLabel(currentStatus);
    const statusLine = textNode('span', statusText);
    statusLine.className = `map-info-current ${currentStatus || 'unknown'}`;
    content.append(statusLine);
    return content;
  }

  const horizon = state.horizon;
  const horizonNumber = Number(horizon.slice(1));
  const forecastStock = station.stock[horizon];
  const forecastStatus = inventoryStatus(forecastStock, station.rackTotCnt);
  const forecastRatio = Number.isFinite(forecastStock)
      && Number.isFinite(station.rackTotCnt) && station.rackTotCnt > 0
    ? forecastStock / station.rackTotCnt * 100
    : null;
  const scenarioViewLabel = state.scenario
    ? state.scenario.view === 'base' ? ' (평소)' : ' (시나리오 적용)'
    : '';
  const forecastLine = textNode(
    'span',
    `+${horizonNumber}시간 뒤 예상 재고 ${formatStock(forecastStock)} / 거치대 ${formatStock(station.rackTotCnt)} (대)${scenarioViewLabel}`
  );
  forecastLine.className = 'map-info-current';
  content.append(forecastLine);

  const forecastRate = Number.isFinite(forecastRatio)
    ? `${forecastRatio.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`
    : '—';
  const forecastStatusLine = textNode(
    'span',
    `예상 재고율 ${forecastRate} · ${inventoryStatusLabel(forecastStatus)}`
  );
  forecastStatusLine.className = `map-info-current ${forecastStatus || 'unknown'}`;
  content.append(forecastStatusLine);

  if (!state.scenario) {
    const index = horizonNumber - 1;
    const probabilities = station.extra?.p_short;
    const overProbabilities = station.extra?.p_over;
    if (Array.isArray(probabilities) && Array.isArray(overProbabilities)
      && Number.isFinite(probabilities[index]) && Number.isFinite(overProbabilities[index])) {
      const probabilityLine = textNode(
        'span',
        `부족 확률 ${Math.round(probabilities[index] * 100)}% · 과잉 확률 ${Math.round(overProbabilities[index] * 100)}%`
      );
      probabilityLine.className = 'map-info-current';
      content.append(probabilityLine);
    }

    const stockRanges = station.extra?.stock_range80;
    const stockRange = Array.isArray(stockRanges) ? stockRanges[index] : null;
    if (Array.isArray(stockRange) && Number.isFinite(stockRange[0]) && Number.isFinite(stockRange[1])) {
      const rangeLine = textNode(
        'span',
        `예상 재고 80% 범위 ${Math.round(stockRange[0]).toLocaleString('ko-KR')}~${Math.round(stockRange[1]).toLocaleString('ko-KR')}대`
      );
      rangeLine.className = 'map-info-current';
      content.append(rangeLine);
    }
  }

  const flow = station.flow?.[horizon];
  const flowValue = Number.isFinite(flow)
    ? `${flow > 0 ? '+' : flow < 0 ? '−' : ''}${Math.abs(flow).toLocaleString('ko-KR', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1
    })}`
    : '—';
  const flowLine = textNode('span', `${flowDirectionForHorizon(horizon)} 순증감 ${flowValue}대`);
  const flowTone = flow < 0 ? 'shortage' : flow > 0 ? 'surplus' : 'neutral';
  flowLine.className = `map-info-flow ${flowTone}`;
  content.append(flowLine);
  return content;
}

function textNode(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function formatStock(value) {
  return Number.isFinite(value) ? value.toLocaleString('ko-KR') : '—';
}

function inventoryStatus(stock, capacity) {
  if (!Number.isFinite(stock) || !Number.isFinite(capacity) || capacity <= 0) return null;
  const ratio = stock / capacity;
  if (ratio <= config.inventoryThresholds.shortageMaxRatio) return 'shortage';
  if (ratio >= config.inventoryThresholds.surplusMinRatio) return 'surplus';
  return 'normal';
}

function scenarioShortageRate(stations, deltaKey, horizon) {
  const horizonIndex = horizon === 'now' ? -1 : Number(horizon.slice(1)) - 1;
  const statuses = stations.map((station) => {
    const frame = station.scenarioFrame;
    if (!frame || !Number.isFinite(frame.stock0)) return null;
    let stock = frame.stock0;
    for (let index = 0; index <= horizonIndex; index += 1) {
      const delta = frame[deltaKey]?.[index];
      if (!Number.isFinite(delta)) return null;
      stock = Math.max(0, stock + delta);
    }
    return inventoryStatus(stock, station.rackTotCnt);
  }).filter(Boolean);
  if (!statuses.length) return null;
  return statuses.filter((status) => status === 'shortage').length / statuses.length * 100;
}

function inventoryStatusLabel(status) {
  return status === 'shortage' ? '부족'
    : status === 'surplus' ? '과잉'
      : status === 'normal' ? '기준 내' : '판정 불가';
}

function updateThresholdNote() {
  const shortage = config.inventoryThresholds.shortageMaxRatio * 100;
  const surplus = config.inventoryThresholds.surplusMinRatio * 100;
  elements.thresholdNote.textContent = `재고율 기준: 부족 ≤${shortage}% · 과잉 ≥${surplus}% · 목표 재고율 미설정`;
}

function openStationInfo(station, marker) {
  const content = renderSelectedStation(station);
  state.infoOverlay.setMap(null);
  state.infoOverlay.setContent(content);
  state.infoOverlay.setPosition(marker.getPosition());
  state.infoOverlay.setMap(state.map);
  content.style.pointerEvents = 'auto';
  if (content.parentNode instanceof HTMLElement) {
    content.parentNode.style.pointerEvents = 'none';
  }
}

function refreshStationInfo({ showMissingToast = false } = {}) {
  if (!state.selectedStationId) return;
  const station = state.allStations.find((item) => item.stationId === state.selectedStationId);
  if (!station) {
    clearSelection();
    if (showMissingToast) showToast('선택한 대여소가 이 시나리오에 없어 선택을 해제했습니다.');
    return;
  }
  const overlay = state.infoOverlay;
  if (!overlay || !state.map || typeof overlay.getMap !== 'function'
      || overlay.getMap() !== state.map) return;
  const content = renderSelectedStation(station);
  overlay.setContent(content);
  content.style.pointerEvents = 'auto';
  if (content.parentNode instanceof HTMLElement) {
    content.parentNode.style.pointerEvents = 'none';
  }
}

function closeStationInfo() {
  if (state.infoOverlay && hasMapSdk()) state.infoOverlay.setMap(null);
}

function clearSelection() {
  state.selectedStationId = '';
  closeStationInfo();
  syncSelectedMarker();
  elements.riskRows.querySelectorAll('.selected').forEach((row) => row.classList.remove('selected'));
}

function clearDistrictFilter() {
  state.district = '';
  elements.districtFilter.value = '';
  elements.mapTitle.textContent = '서울 전체';
  updateBoundaryStyles();
  renderListForCriteriaChange();
}

function handleEmptyMapClick() {
  if (state.selectedStationId) {
    clearSelection();
    return;
  }
  if (mapStage() === 'district' && state.district) clearDistrictFilter();
}

function renderRows({ preservePage = false } = {}) {
  updateSortHeaders();
  const scenarioMode = Boolean(state.scenario);
  elements.riskTable.classList.toggle('scenario-mode', scenarioMode);
  elements.scenarioDeltaHeader.hidden = !scenarioMode;
  const horizonLabel = state.horizon === 'now' ? '현재' : `+${state.horizon.slice(1)}h`;
  elements.scenarioDeltaLabel.textContent = `평소 대비 (${horizonLabel})`;
  const rows = sortedRows();
  const totalPages = Math.max(1, Math.ceil(rows.length / config.pageSize));
  if (!preservePage) state.page = Math.min(state.page, totalPages);
  const start = (state.page - 1) * config.pageSize;
  const pageRows = rows.slice(start, start + config.pageSize);
  const fragment = document.createDocumentFragment();

  for (const station of pageRows) {
    const row = document.createElement('tr');
    row.tabIndex = 0;
    row.dataset.stationId = station.stationId;
    row.classList.toggle('selected', station.stationId === state.selectedStationId);
    const nameCell = document.createElement('td');
    nameCell.className = 'station-cell';
    const name = textNode('span', station.stationName);
    name.className = 'station-main';
    const district = textNode('span', `${station.gu || '자치구 미상'} · ${station.stationId}`);
    district.className = 'station-sub';
    nameCell.append(name, district);
    row.append(nameCell);
    for (const { key } of horizons) row.append(createStockCell(station, key));
    if (scenarioMode) row.append(createScenarioDeltaCell(station));
    row.addEventListener('click', () => selectStation(station, { source: 'row' }));
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        selectStation(station, { source: 'row' });
      }
    });
    fragment.append(row);
  }

  elements.riskRows.replaceChildren(fragment);
  elements.tableEmpty.textContent = state.initialLoadFailed
    ? '데이터를 불러오지 못했습니다'
    : '조건에 맞는 대여소가 없습니다';
  elements.tableEmpty.hidden = rows.length > 0 || !state.hasLoadedData && !state.initialLoadFailed;
  elements.resultCount.textContent = `${rows.length.toLocaleString('ko-KR')}곳`;
  elements.pageStatus.textContent = rows.length
    ? `${(start + 1).toLocaleString('ko-KR')}–${Math.min(start + config.pageSize, rows.length).toLocaleString('ko-KR')} / ${rows.length.toLocaleString('ko-KR')}`
    : '0 / 0';
  elements.previousPage.disabled = state.page <= 1;
  elements.nextPage.disabled = state.page >= totalPages;
  elements.exportCsv.disabled = !state.hasLoadedData || rows.length === 0;
}

function renderDashboard(options = {}) {
  updateFilterSummary();
  renderRows(options);
  updateActiveFilter();
  warnBoundaryDistrictMismatches();
  renderMapLayers();
}

function syncHorizonControls() {
  document.querySelectorAll('[data-horizon]').forEach((button) => {
    button.classList.toggle('active', button.dataset.horizon === state.horizon);
  });
}

function updateActiveFilter() {
  elements.clearDistrict.hidden = !state.district;
  elements.activeFilter.hidden = !state.district;
  elements.activeFilter.textContent = state.district ? `자치구: ${state.district}` : '';
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => { elements.toast.hidden = true; }, 2600);
}

function currentMapStations() {
  return filteredTableStations().filter((station) => Number.isFinite(station.lat) && Number.isFinite(station.lon));
}

function hasMapSdk() {
  return Boolean(window.kakao && window.kakao.maps);
}

function removeDistrictOverlays() {
  for (const overlay of state.districtOverlays) overlay.setMap(null);
  state.districtOverlays = [];
}

function updateBoundaryStyles() {
  const districtStage = mapStage() === 'district';
  for (const [district, polygons] of state.boundaryPolygons) {
    const selected = district === state.district;
    let fillStyle;
    if (!districtStage) {
      fillStyle = selected
        ? BOUNDARY_STYLE.zoomedSelectedFill
        : { ...BOUNDARY_STYLE.neutralFill, fillOpacity: 0 };
    } else {
      const metrics = state.districtMetrics.get(district);
      if (!metrics || !metrics.total) {
        fillStyle = BOUNDARY_STYLE.neutralFill;
      } else {
        const difference = metrics.shortageCount - metrics.surplusCount;
        if (!difference) {
          fillStyle = BOUNDARY_STYLE.neutralFill;
        } else {
          const ratio = difference / metrics.total;
          fillStyle = {
            fillColor: ratio > 0
              ? BOUNDARY_STYLE.shortageFillColor
              : BOUNDARY_STYLE.surplusFillColor,
            fillOpacity: Math.min(Math.abs(ratio) / BOUNDARY_STYLE.fillSaturateRatio, 1)
              * BOUNDARY_STYLE.fillMaxOpacity
          };
        }
      }
    }
    const options = { ...fillStyle, strokeOpacity: 0, clickable: false };
    for (const polygon of polygons) polygon.setOptions(options);
  }
  const lineStyle = districtStage ? BOUNDARY_STYLE.district : BOUNDARY_STYLE.zoomed;
  for (const line of state.boundaryLines) line.setOptions(lineStyle);

  const highlightDistricts = [...new Set([
    state.district,
    ...(districtStage ? [state.boundaryHover] : [])
  ].filter(Boolean))].sort();
  const highlightKey = JSON.stringify(highlightDistricts);
  if (highlightKey === state.boundaryHighlightKey) return;

  for (const polygon of state.boundaryHighlight) polygon.setMap(null);
  state.boundaryHighlight = [];
  state.boundaryHighlightKey = highlightKey;
  if (!state.map || !hasMapSdk()) return;

  const highlightPaths = [];
  for (const district of highlightDistricts) {
    const hitDistrict = state.districtHitData.find((item) => item.name === district);
    if (!hitDistrict) continue;
    for (const part of hitDistrict.parts) {
      const ring = part.outer;
      const closedRing = sameBoundaryPoint(ring[0], ring[ring.length - 1])
        ? ring
        : [...ring, ring[0]];
      highlightPaths.push(closedRing.map(([longitude, latitude]) =>
        new kakao.maps.LatLng(latitude, longitude)));
    }
  }
  for (const path of highlightPaths) {
    state.boundaryHighlight.push(new kakao.maps.Polyline({
      map: state.map,
      path,
      ...BOUNDARY_STYLE.stripe.dark,
      zIndex: 3,
      clickable: false
    }));
  }
  for (const path of highlightPaths) {
    state.boundaryHighlight.push(new kakao.maps.Polyline({
      map: state.map,
      path,
      ...BOUNDARY_STYLE.stripe.light,
      zIndex: 4,
      clickable: false
    }));
  }
}

function sameBoundaryPoint(left, right) {
  return left[0] === right[0] && left[1] === right[1];
}

function buildBoundaryLinePaths(features) {
  const seenEdges = new Set();
  const ringEdges = [];
  let edgeCountBefore = 0;

  for (const feature of features) {
    const { type, coordinates } = feature.geometry || {};
    const polygons = type === 'Polygon'
      ? [coordinates]
      : type === 'MultiPolygon' ? coordinates : [];
    for (const polygon of polygons) {
      for (const ring of polygon) {
        if (!Array.isArray(ring) || ring.length < 2) continue;
        const closed = sameBoundaryPoint(ring[0], ring[ring.length - 1]);
        const edgeCount = closed ? ring.length - 1 : ring.length;
        const edges = [];
        for (let index = 0; index < edgeCount; index += 1) {
          const start = ring[index];
          const end = ring[(index + 1) % ring.length];
          if (sameBoundaryPoint(start, end)) continue;
          const key = [start.join(','), end.join(',')].sort().join('|');
          const unique = !seenEdges.has(key);
          seenEdges.add(key);
          edgeCountBefore += 1;
          edges.push({ start, end, unique });
        }
        if (edges.length) ringEdges.push(edges);
      }
    }
  }

  const paths = [];
  for (const edges of ringEdges) {
    const runs = [];
    let current = [];
    const finishRun = () => {
      if (current.length > 1) runs.push(current);
      current = [];
    };
    for (const edge of edges) {
      if (!edge.unique) {
        finishRun();
        continue;
      }
      if (!current.length) {
        current = [edge.start, edge.end];
      } else if (sameBoundaryPoint(current[current.length - 1], edge.start)) {
        current.push(edge.end);
      } else {
        finishRun();
        current = [edge.start, edge.end];
      }
    }
    finishRun();
    if (runs.length > 1
        && sameBoundaryPoint(runs[runs.length - 1][runs[runs.length - 1].length - 1], runs[0][0])) {
      runs[0] = [...runs[runs.length - 1], ...runs[0].slice(1)];
      runs.pop();
    }
    paths.push(...runs);
  }

  console.debug('자치구 경계 간선 중복 제거:', {
    before: edgeCountBefore,
    after: seenEdges.size,
    removed: edgeCountBefore - seenEdges.size
  });
  return paths;
}

function createDistrictBoundaryPolygons() {
  if (!boundaryGeoJSON || !state.map || !hasMapSdk() || state.boundaryPolygons.size) return;

  for (const feature of boundaryGeoJSON.features) {
    const district = feature.properties?.name;
    const { type, coordinates } = feature.geometry || {};
    if (!district || !coordinates) continue;
    const polygonCoordinates = type === 'Polygon'
      ? [coordinates]
      : type === 'MultiPolygon' ? coordinates : [];
    for (const polygonRings of polygonCoordinates) {
      const paths = polygonRings.map((ring) => ring.map(([longitude, latitude]) =>
        new kakao.maps.LatLng(latitude, longitude)));
      const polygon = new kakao.maps.Polygon({
        map: state.map,
        path: paths,
        strokeOpacity: 0,
        ...BOUNDARY_STYLE.neutralFill,
        zIndex: 1,
        clickable: false
      });
      if (!state.boundaryPolygons.has(district)) state.boundaryPolygons.set(district, []);
      state.boundaryPolygons.get(district).push(polygon);
    }
  }
  updateBoundaryStyles();
}

function createBoundaryLines() {
  if (!state.map || !hasMapSdk() || !state.boundaryLinePaths.length || state.boundaryLines.length) return;
  const style = mapStage() === 'district' ? BOUNDARY_STYLE.district : BOUNDARY_STYLE.zoomed;
  for (const coordinates of state.boundaryLinePaths) {
    state.boundaryLines.push(new kakao.maps.Polyline({
      map: state.map,
      path: coordinates.map(([longitude, latitude]) => new kakao.maps.LatLng(latitude, longitude)),
      ...style,
      zIndex: 2,
      clickable: false
    }));
  }
}
function findDistrictAt(latitude, longitude) {
  for (const district of state.districtHitData) {
    for (const part of district.parts) {
      const { minLng, maxLng, minLat, maxLat } = part.bbox;
      if (longitude < minLng || longitude > maxLng || latitude < minLat || latitude > maxLat) continue;
      const insideRing = (ring) => {
        let inside = false;
        for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
          const [currentLng, currentLat] = ring[index];
          const [previousLng, previousLat] = ring[previous];
          if ((currentLat > latitude) !== (previousLat > latitude)
              && longitude < (previousLng - currentLng) * (latitude - currentLat)
                / (previousLat - currentLat) + currentLng) {
            inside = !inside;
          }
        }
        return inside;
      };
      if (insideRing(part.outer) && !part.holes.some(insideRing)) return district.name;
    }
  }
  return '';
}

function setMapCursor(cursor) {
  if (state.map && typeof state.map.setCursor === 'function') state.map.setCursor(cursor);
}

function handleBoundaryMouseMove(event) {
  if (mapStage() !== 'district') {
    setMapCursor('');
    return;
  }
  state.boundaryPointer = { clientX: event.clientX, clientY: event.clientY };
  if (state.boundaryHoverFrame) return;

  state.boundaryHoverFrame = window.requestAnimationFrame(() => {
    state.boundaryHoverFrame = 0;
    if (mapStage() !== 'district' || !state.boundaryPointer || !state.map) {
      setMapCursor('');
      return;
    }
    const mapElement = document.getElementById('map');
    const rect = mapElement.getBoundingClientRect();
    const x = state.boundaryPointer.clientX - rect.left;
    const y = state.boundaryPointer.clientY - rect.top;
    const coordinate = state.map.getProjection().coordsFromContainerPoint(
      new kakao.maps.Point(x, y)
    );
    const district = findDistrictAt(coordinate.getLat(), coordinate.getLng());
    if (district !== state.boundaryHover) {
      state.boundaryHover = district;
      updateBoundaryStyles();
    }
    setMapCursor(district ? 'pointer' : '');
  });
}

function handleBoundaryMouseLeave() {
  state.boundaryPointer = null;
  if (state.boundaryHoverFrame) {
    window.cancelAnimationFrame(state.boundaryHoverFrame);
    state.boundaryHoverFrame = 0;
  }
  if (state.boundaryHover) {
    state.boundaryHover = '';
    updateBoundaryStyles();
  }
  setMapCursor('');
}

function warnBoundaryDistrictMismatches() {
  if (!boundaryGeoJSON || !state.allStations.length) return;
  const boundaryNames = new Set(boundaryGeoJSON.features
    .map((feature) => feature.properties?.name)
    .filter(Boolean));
  const stationNames = new Set(state.allStations.map((station) => station.gu).filter(Boolean));
  const boundaryNamesWithoutStations = [...boundaryNames].filter((name) => !stationNames.has(name)).sort();
  const stationNamesWithoutBoundaries = [...stationNames].filter((name) => !boundaryNames.has(name)).sort();
  if (!boundaryNamesWithoutStations.length && !stationNamesWithoutBoundaries.length) {
    boundaryMismatchSignature = '';
    return;
  }
  const signature = JSON.stringify([boundaryNamesWithoutStations, stationNamesWithoutBoundaries]);
  if (signature === boundaryMismatchSignature) return;
  boundaryMismatchSignature = signature;
  console.warn('자치구 경계 GeoJSON과 대여소 데이터의 구 이름이 일치하지 않습니다.', {
    boundaryNamesWithoutStations,
    stationNamesWithoutBoundaries
  });
}

function loadBoundaryData() {
  if (!boundaryDataPromise) {
    boundaryDataPromise = fetch('/temp-data/seoul-gu.geojson')
      .then((response) => {
        if (!response.ok) throw new Error(`경계 데이터 요청 실패: ${response.status}`);
        return response.json();
      })
      .then((data) => {
        if (!Array.isArray(data.features)) throw new Error('경계 데이터 형식이 올바르지 않습니다');
        boundaryGeoJSON = data;
        state.districtHitData = data.features.flatMap((feature) => {
          const name = feature.properties?.name;
          const { type, coordinates } = feature.geometry || {};
          if (!name || !coordinates) return [];
          const polygons = type === 'Polygon'
            ? [coordinates]
            : type === 'MultiPolygon' ? coordinates : [];
          const parts = polygons.flatMap((rings) => {
            const [outer, ...holes] = rings;
            if (!Array.isArray(outer) || !outer.length) return [];
            const longitudes = outer.map(([longitude]) => longitude);
            const latitudes = outer.map(([, latitude]) => latitude);
            return [{
              outer,
              holes,
              bbox: {
                minLng: Math.min(...longitudes),
                maxLng: Math.max(...longitudes),
                minLat: Math.min(...latitudes),
                maxLat: Math.max(...latitudes)
              }
            }];
          });
          return parts.length ? [{ name, parts }] : [];
        });
        state.boundaryLinePaths = buildBoundaryLinePaths(data.features);
        state.boundaryHighlightKey = '';
        state.districtCenters.clear();
        if (hasMapSdk()) {
          for (const feature of data.features) {
            const district = feature.properties?.name;
            const center = feature.properties?.center;
            if (!district || !Array.isArray(center)
                || !Number.isFinite(center[0]) || !Number.isFinite(center[1])) continue;
            state.districtCenters.set(district, new kakao.maps.LatLng(center[1], center[0]));
          }
        }
        createDistrictBoundaryPolygons();
        createBoundaryLines();
        warnBoundaryDistrictMismatches();
        if (state.map && mapStage() === 'district') renderMapLayers();
      })
      .catch((error) => {
        console.warn('자치구 경계선을 불러오지 못했습니다.', error);
      });
  }
  return boundaryDataPromise;
}

function stationGroups(stations) {
  const groups = new Map();
  for (const station of stations) {
    if (!station.gu) continue;
    if (!groups.has(station.gu)) groups.set(station.gu, []);
    groups.get(station.gu).push(station);
  }
  return groups;
}

function mapMetricValue(station) {
  return state.horizon === 'now' ? station.stock.now : station.flow[state.horizon];
}

function districtRisk(stations) {
  const validStations = stations.filter((station) => inventoryStatus(
    station.stock[state.horizon], station.rackTotCnt
  ));
  const shortageCount = validStations.filter((station) => inventoryStatus(
    station.stock[state.horizon], station.rackTotCnt
  ) === 'shortage').length;
  const surplusCount = validStations.filter((station) => inventoryStatus(
    station.stock[state.horizon], station.rackTotCnt
  ) === 'surplus').length;
  const total = validStations.length;
  const dominantRatio = total ? Math.max(shortageCount, surplusCount) / total : 0;
  return {
    total,
    shortageCount,
    surplusCount,
    amount: stations.reduce((sum, station) => {
      const value = mapMetricValue(station);
      return Number.isFinite(value) ? sum + (state.horizon === 'now' ? value : Math.abs(value)) : sum;
    }, 0),
    color: shortageCount > surplusCount ? 'shortage'
      : surplusCount > shortageCount ? 'surplus' : 'normal',
    dominantRatio
  };
}

function makeDistrictBubble(district, stations, metrics, diameter, intensity) {
  const content = document.createElement('button');
  content.type = 'button';
  content.className = `district-bubble ${metrics.color}`;
  content.style.setProperty('--intensity', `${intensity * 100}%`);
  content.style.width = `${diameter}px`;
  content.style.height = `${diameter}px`;
  content.style.minWidth = `${diameter}px`;
  content.style.minHeight = `${diameter}px`;
  content.style.color = 'var(--ink)';
  content.style.whiteSpace = 'nowrap';
  content.append(textNode('strong', district));
  const subline = `${metrics.amount.toLocaleString('ko-KR')} (대)`;
  content.append(textNode('span', subline));
  content.title = `부족 ${metrics.shortageCount}곳 · 과잉 ${metrics.surplusCount}곳 · 기준 판정 ${metrics.total}곳`;
  content.addEventListener('mouseenter', () => {
    state.boundaryHover = district;
    updateBoundaryStyles();
  });
  content.addEventListener('mouseleave', () => {
    state.boundaryHover = '';
    updateBoundaryStyles();
  });
  content.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (hasMapSdk() && typeof kakao.maps.event?.preventMap === 'function') kakao.maps.event.preventMap();
    selectDistrictFromMap(district);
  });
  const center = state.districtCenters.get(district) || (stations.length
    ? new kakao.maps.LatLng(
      stations.reduce((sum, station) => sum + station.lat, 0) / stations.length,
      stations.reduce((sum, station) => sum + station.lon, 0) / stations.length
    )
    : state.map.getCenter());
  return new kakao.maps.CustomOverlay({
    map: state.map,
    position: center,
    content,
    yAnchor: 0,
    zIndex: 4
  });
}

function selectDistrictFromMap(district) {
  state.district = district;
  elements.districtFilter.value = district;
  updateBoundaryStyles();
  renderListForCriteriaChange();
  focusDistrict(district);
}

function mapStage() {
  if (!state.map || !hasMapSdk()) return 'district';
  const level = state.map.getLevel();
  if (level >= config.map.districtBubbleLevel) return 'district';
  if (level >= config.map.clusterLevel) return 'cluster';
  return 'station';
}

function markerImageFor(station) {
  const metric = mapMetricValue(station);
  const selected = station.stationId === state.selectedStationId;
  const markerBaseSize = config.map.markerImageSize;
  const ratio = Number.isFinite(metric) && state.mapMetricMaximum > 0
    ? Math.abs(metric) / state.mapMetricMaximum
    : 0;
  const regularSize = !Number.isFinite(metric) || ratio < config.map.markerSmallRatio
    ? markerBaseSize + config.map.markerSmallSizeOffset
    : ratio < config.map.markerMediumRatio
      ? markerBaseSize
      : markerBaseSize + config.map.markerLargeSizeOffset;
  const width = selected ? markerBaseSize * 1.5 : regularSize;
  const height = selected ? Math.round(markerBaseSize * 54 / 28) : Math.round(regularSize * 36 / 28);
  const anchor = Math.round(width / 2);
  const palette = getComputedStyle(document.documentElement);
  const status = inventoryStatus(station.stock[state.horizon], station.rackTotCnt);
  const color = status === 'shortage'
    ? palette.getPropertyValue('--shortage').trim()
    : status === 'surplus'
      ? palette.getPropertyValue('--surplus').trim()
      : palette.getPropertyValue('--normal').trim();
  const outlineColor = selected ? palette.getPropertyValue('--ink').trim() : 'white';
  const outlineWidth = selected ? 3 : 2;
  const viewBox = selected ? '-1 -1 30 38' : '0 0 28 36';
  const currentLabel = '<circle cx="14" cy="14" r="4" fill="white"/>';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}"><path d="M14 1C6.82 1 1 6.82 1 14c0 9.5 13 21 13 21s13-11.5 13-21C27 6.82 21.18 1 14 1Z" fill="${color}" stroke="${outlineColor}" stroke-width="${outlineWidth}"/>${currentLabel}</svg>`;
  return new kakao.maps.MarkerImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, new kakao.maps.Size(width, height), {
    offset: new kakao.maps.Point(anchor, height)
  });
}

function markerTitleFor(station) {
  const horizonLabel = state.horizon === 'now' ? '현재' : `+${state.horizon.slice(1)}시간 예상`;
  const stock = station.stock[state.horizon];
  const status = inventoryStatus(stock, station.rackTotCnt);
  return `${station.stationName} · ${horizonLabel} 재고 ${formatStock(stock)} / ${formatStock(station.rackTotCnt)}대 · ${inventoryStatusLabel(status)}`;
}

function syncSelectedMarker() {
  if (!state.map || !hasMapSdk()) return;
  const stationsById = new Map(state.allStations.map((station) => [station.stationId, station]));
  state.markers.forEach((marker, stationId) => {
    const station = stationsById.get(stationId);
    if (!station) {
      marker.setZIndex(0);
      return;
    }
    marker.setImage(markerImageFor(station));
    marker.setZIndex(stationId === state.selectedStationId ? 10 : 0);
  });
}

function getMarker(station) {
  let marker = state.markers.get(station.stationId);
  if (!marker) {
    marker = new kakao.maps.Marker({
      position: new kakao.maps.LatLng(station.lat, station.lon),
      title: markerTitleFor(station),
      image: markerImageFor(station),
      zIndex: station.stationId === state.selectedStationId ? 10 : 0,
      clickable: true
    });
    kakao.maps.event.addListener(marker, 'click', () => {
      if (hasMapSdk() && typeof kakao.maps.event?.preventMap === 'function') kakao.maps.event.preventMap();
      const currentStation = state.allStations.find((item) => item.stationId === station.stationId) || station;
      selectStation(currentStation, { focusMap: false, openInfo: true, marker });
    });
    state.markers.set(station.stationId, marker);
  } else {
    marker.setPosition(new kakao.maps.LatLng(station.lat, station.lon));
    marker.setImage(markerImageFor(station));
    marker.setTitle(markerTitleFor(station));
  }
  marker.setZIndex(station.stationId === state.selectedStationId ? 10 : 0);
  return marker;
}

function updateVisibleStationMarkers(stations = currentMapStations()) {
  const bounds = state.map.getBounds();
  const padLat = 0.012;
  const padLon = 0.018;
  const southWest = bounds.getSouthWest();
  const northEast = bounds.getNorthEast();
  const visible = [];

  for (const station of stations) {
    const inside = station.lat >= southWest.getLat() - padLat && station.lat <= northEast.getLat() + padLat
      && station.lon >= southWest.getLng() - padLon && station.lon <= northEast.getLng() + padLon;
    let marker = state.markers.get(station.stationId);
    if (!inside) {
      if (marker) marker.setMap(null);
      continue;
    }
    marker = getMarker(station);
    marker.setMap(state.map);
    visible.push(marker);
  }
  return visible;
}

function mapMetricMaximumForStage(stations, stage) {
  let candidates = stations;
  if (stage === 'station') {
    const bounds = state.map.getBounds();
    const southWest = bounds.getSouthWest();
    const northEast = bounds.getNorthEast();
    candidates = stations.filter((station) =>
      station.lat >= southWest.getLat() - 0.012 && station.lat <= northEast.getLat() + 0.012
      && station.lon >= southWest.getLng() - 0.018 && station.lon <= northEast.getLng() + 0.018);
  }
  return candidates.reduce((maximum, station) => {
    const value = mapMetricValue(station);
    return Number.isFinite(value) ? Math.max(maximum, Math.abs(value)) : maximum;
  }, 0);
}

function renderMapLayers() {
  if (!hasMapSdk() || !state.map || !state.clusterer) {
    updateScenarioMapStatus();
    return;
  }
  const stage = mapStage();
  createDistrictBoundaryPolygons();
  createBoundaryLines();
  warnBoundaryDistrictMismatches();
  const stations = currentMapStations();
  state.mapMetricMaximum = mapMetricMaximumForStage(stations, stage);
  const selectedStation = stations.find((station) => station.stationId === state.selectedStationId);
  if (stage !== 'district') {
    state.boundaryHover = '';
    setMapCursor('');
  }
  removeDistrictOverlays();
  state.clusterer.clear();

  for (const marker of state.markers.values()) marker.setMap(null);
  state.mapStage = stage;

  const showSelectedStation = () => {
    if (!selectedStation) return;
    const marker = getMarker(selectedStation);
    marker.setZIndex(10);
    marker.setMap(state.map);
    state.infoOverlay.setPosition(marker.getPosition());
  };

  if (stage === 'district') {
    const displayDistricts = [...stationGroups(stations).keys()];
    const allGroups = stationGroups(state.allStations.filter((station) =>
      Number.isFinite(station.lat) && Number.isFinite(station.lon)));
    const metricsByDistrict = new Map(
      [...new Set([...allGroups.keys(), ...displayDistricts])].map((district) => {
        const group = allGroups.get(district) || [];
        return [district, { group, metrics: districtRisk(group) }];
      })
    );
    state.districtMetrics = new Map([...metricsByDistrict].map(([district, { metrics }]) => [district, {
      color: metrics.color,
      shortageCount: metrics.shortageCount,
      surplusCount: metrics.surplusCount,
      total: metrics.total
    }]));
    const districtMetrics = displayDistricts.map((district) => ({
      district,
      group: metricsByDistrict.get(district).group,
      metrics: metricsByDistrict.get(district).metrics
    }));
    updateBoundaryStyles();
    const maxAmount = Math.max(0, ...districtMetrics.map(({ metrics }) => metrics.amount));
    const bubbleScaleByLevel = config.map.bubbleScaleByLevel;
    const bubbleScaleLevels = Object.keys(bubbleScaleByLevel).map(Number).sort((a, b) => a - b);
    const minBubbleScaleLevel = bubbleScaleLevels[0];
    const maxBubbleScaleLevel = bubbleScaleLevels[bubbleScaleLevels.length - 1];
    const zoomLevel = state.map.getLevel();
    const bubbleScale = zoomLevel < minBubbleScaleLevel
      ? bubbleScaleByLevel[minBubbleScaleLevel]
      : zoomLevel > maxBubbleScaleLevel
        ? bubbleScaleByLevel[maxBubbleScaleLevel]
        : bubbleScaleByLevel[zoomLevel] || 1;
    const bubbles = districtMetrics.map(({ district, group, metrics }) => {
      const baseDiameter = maxAmount > 0
        ? Math.max(config.map.districtBubbleMinDiameter,
          Math.min(config.map.districtBubbleMaxDiameter,
            Math.sqrt(metrics.amount / maxAmount) * config.map.districtBubbleMaxDiameter))
        : config.map.districtBubbleMinDiameter;
      const diameter = baseDiameter * bubbleScale;
      const intensity = metrics.shortageCount === metrics.surplusCount
        ? 0.3
        : 0.15 + 0.55 * metrics.dominantRatio;
      return { district, group, metrics, diameter, intensity };
    }).sort((left, right) => right.diameter - left.diameter);
    for (const { district, group, metrics, diameter, intensity } of bubbles) {
      state.districtOverlays.push(makeDistrictBubble(district, group, metrics, diameter, intensity));
    }
    showSelectedStation();
    elements.mapStatus.textContent = `${state.district ? '자치구 범위' : '서울 전체'} · 자치구별 지표`;
    updateScenarioMapStatus();
    return;
  }

  updateBoundaryStyles();

  if (stage === 'cluster') {
    const markers = stations
      .filter((station) => station.stationId !== state.selectedStationId)
      .map(getMarker);
    state.clusterer.addMarkers(markers);
    showSelectedStation();
    elements.mapStatus.textContent = `${stations.length.toLocaleString('ko-KR')}개 대여소 · 클러스터 보기`;
    updateScenarioMapStatus();
    return;
  }

  const visibleMarkers = updateVisibleStationMarkers(
    stations.filter((station) => station.stationId !== state.selectedStationId)
  );
  showSelectedStation();
  elements.mapStatus.textContent = `${visibleMarkers.length.toLocaleString('ko-KR')}개 대여소 · ${state.horizon === 'now' ? '현재 재고' : '현재 화면'}`;
  updateScenarioMapStatus();
}

function refreshPointVisibility() {
  renderMapLayers();
}

function focusDistrict(district) {
  if (!hasMapSdk() || !state.map) return;
  const stations = state.allStations.filter((station) => station.gu === district
    && station.lat >= SEOUL_COORDINATE_BOUNDS.minLat
    && station.lat <= SEOUL_COORDINATE_BOUNDS.maxLat
    && station.lon >= SEOUL_COORDINATE_BOUNDS.minLon
    && station.lon <= SEOUL_COORDINATE_BOUNDS.maxLon);
  if (!stations.length) return;
  const bounds = new kakao.maps.LatLngBounds();
  stations.forEach((station) => bounds.extend(new kakao.maps.LatLng(station.lat, station.lon)));
  state.map.setBounds(bounds, 70, 60, 70, 60);
  if (state.map.getLevel() >= config.map.districtBubbleLevel) {
    state.map.setLevel(config.map.clusterLevel, { animate: true });
  } else {
    state.map.panTo(bounds.getCenter());
  }
  document.getElementById('mapTitle').textContent = district;
}

function focusStation(station) {
  selectStation(station, { focusMap: true, openInfo: true, source: 'search' });
}

function showSuggestions(query) {
  const normalized = query.trim().toLocaleLowerCase('ko-KR');
  state.suggestions = [];
  state.activeSuggestion = -1;
  elements.suggestions.replaceChildren();
  if (!normalized) { closeSuggestions(); return; }

  const districts = [...new Set(state.allStations.map((station) => station.gu).filter(Boolean))]
    .filter((district) => district.toLocaleLowerCase('ko-KR').includes(normalized))
    .slice(0, 3)
    .map((gu) => ({ kind: 'district', gu, label: gu, meta: '자치구로 이동' }));
  const stationResults = state.allStations
    .filter((station) => `${station.stationName} ${station.stationId} ${station.gu}`.toLocaleLowerCase('ko-KR').includes(normalized))
    .slice(0, Math.max(0, 10 - districts.length))
    .map((station) => ({ kind: 'station', station, label: station.stationName, meta: `${station.gu} · ${station.stationId}` }));
  state.suggestions = [...districts, ...stationResults];

  if (!state.suggestions.length) {
    const empty = textNode('div', '검색 결과가 없습니다.');
    empty.className = 'suggestion-empty';
    elements.suggestions.append(empty);
  } else {
    const districtMatches = state.suggestions.filter((item) => item.kind === 'district');
    const stationMatches = state.suggestions.filter((item) => item.kind === 'station');
    if (districtMatches.length) appendSuggestionGroup('자치구', districtMatches);
    if (stationMatches.length) appendSuggestionGroup('대여소', stationMatches);
  }
  elements.suggestions.hidden = false;
  elements.search.setAttribute('aria-expanded', 'true');
}

function appendSuggestionGroup(label, items) {
  const groupLabel = textNode('div', label);
  groupLabel.className = 'suggestion-group-label';
  elements.suggestions.append(groupLabel);
  for (const item of items) {
    const index = state.suggestions.indexOf(item);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'suggestion-item';
    button.setAttribute('role', 'option');
    button.dataset.suggestionIndex = String(index);
    const copy = document.createElement('span');
    copy.className = 'suggestion-copy';
    const name = textNode('span', item.label);
    name.className = 'suggestion-name';
    const meta = textNode('span', item.meta);
    meta.className = 'suggestion-meta';
    const kind = textNode('span', item.kind === 'district' ? '구 이동' : '대여소');
    kind.className = 'suggestion-kind';
    copy.append(name, meta);
    button.append(copy, kind);
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => chooseSuggestion(index));
    elements.suggestions.append(button);
  }
}

function closeSuggestions() {
  elements.suggestions.hidden = true;
  elements.search.setAttribute('aria-expanded', 'false');
  state.activeSuggestion = -1;
}

function highlightSuggestion(index) {
  const buttons = [...elements.suggestions.querySelectorAll('.suggestion-item')];
  if (!buttons.length) return;
  state.activeSuggestion = (index + buttons.length) % buttons.length;
  buttons.forEach((button, buttonIndex) => {
    button.classList.toggle('active', buttonIndex === state.activeSuggestion);
    button.setAttribute('aria-selected', String(buttonIndex === state.activeSuggestion));
  });
  buttons[state.activeSuggestion].scrollIntoView({ block: 'nearest' });
}

function chooseSuggestion(index) {
  const item = state.suggestions[index];
  if (!item) return;
  closeSuggestions();
  if (item.kind === 'district') {
    state.district = item.gu;
    elements.districtFilter.value = item.gu;
    updateBoundaryStyles();
    renderListForCriteriaChange();
    focusDistrict(item.gu);
    return;
  }
  elements.search.value = item.station.stationName;
  focusStation(item.station);
}

function buildCsv(rows) {
  const columns = [
    ['stationId', '대여소ID'], ['stationName', '대여소명'], ['gu', '자치구'], ['rackTotCnt', '거치대'],
    ['now', '현재 재고'], ['flowH1', '순증감 +1h'], ['flowH2', '순증감 +2h'], ['flowH3', '순증감 +3h'],
    ['stockH1', '예상 재고 +1h'], ['stockH2', '예상 재고 +2h'], ['stockH3', '예상 재고 +3h']
  ];
  const escape = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const lines = [columns.map(([, label]) => escape(label)).join(',')];
  for (const station of rows) {
    const record = {
      stationId: station.stationId, stationName: station.stationName, gu: station.gu, rackTotCnt: station.rackTotCnt,
      now: station.stock.now,
      flowH1: station.flow.h1, flowH2: station.flow.h2, flowH3: station.flow.h3,
      stockH1: station.stock.h1, stockH2: station.stock.h2, stockH3: station.stock.h3
    };
    lines.push(columns.map(([key]) => escape(record[key])).join(','));
  }
  return `\ufeff${lines.join('\r\n')}`;
}

function exportCsv() {
  const rows = sortedCsvRows();
  if (!state.hasLoadedData || rows.length === 0) return;
  const blob = new Blob([buildCsv(rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const date = new Date().toISOString().slice(0, 10);
  link.download = state.scenario
    ? `scenario-${state.scenario.id}-${state.scenario.slot}-${date}.csv`
    : `bikebike-flow-${config.demoForecasts ? 'demo-' : ''}${date}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function setupResizeHandle() {
  const handle = document.getElementById('resizeHandle');
  const move = (event) => {
    if (!state.isDragging) return;
    const width = Math.min(window.innerWidth * 0.55, Math.max(390, window.innerWidth - event.clientX));
    elements.dashboardLayout.style.setProperty('--panel-width', `${width}px`);
    if (state.map && hasMapSdk()) state.map.relayout();
  };
  const stop = () => {
    if (!state.isDragging) return;
    state.isDragging = false;
    document.body.classList.remove('resizing');
    if (state.map && hasMapSdk()) state.map.relayout();
  };
  handle.addEventListener('pointerdown', (event) => {
    state.isDragging = true;
    handle.setPointerCapture(event.pointerId);
    document.body.classList.add('resizing');
  });
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', stop);
  handle.addEventListener('pointercancel', stop);
  handle.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const current = elements.dashboardLayout.getBoundingClientRect().width * 0.36;
    const adjustment = event.key === 'ArrowLeft' ? 24 : -24;
    const width = Math.min(window.innerWidth * 0.55, Math.max(390, current + adjustment));
    elements.dashboardLayout.style.setProperty('--panel-width', `${width}px`);
    if (state.map && hasMapSdk()) state.map.relayout();
  });
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => { elements.toast.hidden = true; }, 2600);
}

async function loadData({ force = false, showMissingToast = false } = {}) {
  if (state.scenario || state.dataSource === 'model' || state.isLoading) return;
  if (!force && Number.isFinite(state.nextFetchAt) && Date.now() / 1000 < state.nextFetchAt) return;
  state.isLoading = true;
  updateRefreshButton();
  elements.retryLoad.disabled = true;
  elements.refreshButton.classList.add('loading');
  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 10000);
  try {
    const response = await fetch(config.apiEndpoint, { cache: 'no-store', signal: controller.signal });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || '대여소 데이터를 불러오지 못했습니다.');
    const dashboardData = toDashboardData(payload);
    state.seoulStations = dashboardData.stations;
    if (state.dataSource !== 'seoul') return;
    state.liveStations = dashboardData.stations;
    state.baseTime = dashboardData.baseTime;
    state.historyHour = dashboardData.historyHour;
    state.fetchedAt = dashboardData.fetchedAt;
    state.nextFetchAt = dashboardData.stale
      ? Date.now() / 1000 + config.refreshIntervalMs / 1000
      : dashboardData.nextFetchAt;
    state.source = dashboardData.source;
    state.stale = dashboardData.stale;
    state.staleReason = dashboardData.staleReason;
    state.hasLoadedData = true;
    state.initialLoadFailed = false;
    state.refreshFailed = false;
    elements.dataError.hidden = true;
    elements.retryLoad.disabled = false;
    state.risk = 'all';
    syncHorizonControls();
    state.demoForecasts = config.demoForecasts && state.liveStations.some((station) => station.forecastSource === 'demo');
    state.allStations = state.scenario
      ? buildScenarioStations(state.scenarioData?.frames.get(getScenarioFrameKey()), state.scenario)
      : state.liveStations;
    syncScenarioControls();
    fillDistrictSelect();
    elements.districtFilter.value = state.district;
    updateDataStatus();
    refreshStationInfo({ showMissingToast });
    renderListForCriteriaChange();
    const stationsWithCoordinates = state.allStations.filter((station) =>
      Number.isFinite(station.lat) && Number.isFinite(station.lon));
    if (state.map && hasMapSdk() && stationsWithCoordinates.length) {
      const bounds = new kakao.maps.LatLngBounds();
      stationsWithCoordinates.forEach((station) => bounds.extend(new kakao.maps.LatLng(station.lat, station.lon)));
      state.map.setBounds(bounds, 40, 40, 40, 40);
      document.getElementById('mapTitle').textContent = '서울 전체';
    }
    if (state.map) {
      elements.mapStatus.textContent = `${stationsWithCoordinates.length.toLocaleString('ko-KR')}개 대여소 데이터`;
    }
    updateScenarioMapStatus();

  } catch (error) {
    if (state.dataSource !== 'seoul') return;
    state.nextFetchAt = Date.now() / 1000 + config.refreshIntervalMs / 1000;
    if (state.hasLoadedData) {
      state.refreshFailed = true;
      state.stale = true;
      updateDataAge();
    } else {
      showInitialLoadFailure();
    }
    if (timedOut || error instanceof Error && error.name === 'AbortError') {
      elements.dataFreshness.title = '데이터 요청이 10초 안에 완료되지 않았습니다.';
    }
  } finally {
    window.clearTimeout(timeoutId);
    state.isLoading = false;
    elements.refreshButton.classList.remove('loading');
    elements.retryLoad.disabled = false;
    updateRefreshButton();
  }
}

function setupMap() {
  if (!hasMapSdk() || !window.kakao.maps.Map || !window.kakao.maps.MarkerClusterer
      || !window.kakao.maps.CustomOverlay || !window.kakao.maps.event
      || typeof window.kakao.maps.event.addListener !== 'function') {
    showMapUnavailable();
    return false;
  }
  try {
    state.map = new window.kakao.maps.Map(document.getElementById('map'), {
      center: new window.kakao.maps.LatLng(37.5665, 126.9780),
      level: 9
    });
    createDistrictBoundaryPolygons();
    createBoundaryLines();
    state.clusterer = new window.kakao.maps.MarkerClusterer({
      map: state.map,
      averageCenter: true,
      minLevel: config.map.clusterLevel,
      gridSize: 55,
      styles: [{
        width: '40px', height: '40px', borderRadius: '50%',
        background: '#43594d', color: '#fff', textAlign: 'center', lineHeight: '40px',
        fontFamily: 'DM Mono, monospace', fontSize: '11px', border: '2px solid #fff', boxShadow: '0 2px 8px #15221b4d'
      }]
    });
    state.infoOverlay = new window.kakao.maps.CustomOverlay({
      position: state.map.getCenter(),
      content: document.createElement('div'),
      xAnchor: 0.5,
      yAnchor: 1,
      zIndex: 11,
      clickable: true
    });
    window.kakao.maps.event.addListener(state.map, 'click', handleEmptyMapClick);
    window.kakao.maps.event.addListener(state.map, 'zoom_changed', renderMapLayers);
    window.kakao.maps.event.addListener(state.map, 'idle', refreshPointVisibility);
    const mapElement = document.getElementById('map');
    mapElement.addEventListener('mousemove', handleBoundaryMouseMove);
    mapElement.addEventListener('mouseleave', handleBoundaryMouseLeave);
    window.addEventListener('resize', () => {
      if (state.map && hasMapSdk()) state.map.relayout();
    });
    return true;
  } catch {
    state.map = null;
    state.clusterer = null;
    state.infoOverlay = null;
    showMapUnavailable();
    return false;
  }
}

function showMapUnavailable() {
  document.querySelector('.map-panel').classList.add('map-unavailable');
  document.getElementById('map').replaceChildren();
  elements.mapStatus.textContent = '지도를 불러오지 못했습니다';
}

function bindControls() {
  syncHorizonControls();
  syncScenarioControls();
  elements.demoDataNote.hidden = !config.demoForecasts;
  elements.refreshButton.addEventListener('click', () => loadData({ force: true }));
  elements.retryLoad.addEventListener('click', () => loadData({ force: true }));
  elements.exportCsv.addEventListener('click', exportCsv);
  elements.districtFilter.addEventListener('change', () => {
    state.district = elements.districtFilter.value;
    updateBoundaryStyles();
    renderListForCriteriaChange();
    if (state.district) focusDistrict(state.district);
  });
  elements.clearDistrict.addEventListener('click', () => {
    clearDistrictFilter();
  });
  document.querySelectorAll('[data-flow-filter]').forEach((button) => {
    button.addEventListener('click', () => {
      state.flowFilter = button.dataset.flowFilter;
      document.querySelectorAll('[data-flow-filter]').forEach((item) => {
        const active = item === button;
        item.classList.toggle('active', active);
        item.setAttribute('aria-pressed', String(active));
      });
      renderListForCriteriaChange();
    });
  });
  document.querySelectorAll('[data-horizon]').forEach((button) => {
    button.addEventListener('click', () => {
      state.horizon = button.dataset.horizon;
      syncHorizonControls();
      renderListForCriteriaChange();
      refreshStationInfo();
    });
  });
  document.querySelectorAll('[data-scenario-choice]').forEach((button) => {
    button.addEventListener('click', () => selectScenario(button.dataset.scenarioChoice));
  });
  elements.replayDateSelect.addEventListener('change', () => {
    if (state.dataSource === 'model' && !state.scenario) {
      applyModelSelection(elements.replayDateSelect.value, state.modelHour);
    }
  });
  elements.replayHourSelect.addEventListener('change', () => {
    if (state.dataSource === 'model' && !state.scenario) {
      applyModelSelection(state.modelDate, elements.replayHourSelect.value);
    }
  });
  elements.previousReplayHour.addEventListener('click', () => changeReplayHour(-1));
  elements.nextReplayHour.addEventListener('click', () => changeReplayHour(1));
  elements.scenarioOptionSelect.addEventListener('change', () => {
    if (!state.scenario) return;
    const scenario = { ...state.scenario, option: elements.scenarioOptionSelect.value };
    const item = state.scenarioData.itemsByKey[getScenarioFrameKey(scenario)];
    if (item) applyScenarioSelection(scenario, { refreshInfo: true });
  });
  elements.scenarioSlotSelect.addEventListener('change', () => {
    if (!state.scenario) return;
    const scenario = { ...state.scenario, slot: elements.scenarioSlotSelect.value };
    const item = state.scenarioData.itemsByKey[getScenarioFrameKey(scenario)];
    if (item) applyScenarioSelection(scenario, { refreshInfo: true });
  });
  document.querySelectorAll('[data-scenario-view]').forEach((button) => {
    button.addEventListener('click', () => {
      if (!state.scenario) return;
      state.scenario.view = button.dataset.scenarioView;
      renderScenarioSelection();
      refreshStationInfo();
    });
  });
  document.querySelectorAll('[data-sort]').forEach((button) => {
    button.addEventListener('click', () => sortBy(button.dataset.sort));
  });
  elements.previousPage.addEventListener('click', () => { state.page -= 1; renderRows(); });
  elements.nextPage.addEventListener('click', () => { state.page += 1; renderRows(); });

  elements.search.addEventListener('input', () => {
    showSuggestions(elements.search.value);
    renderDashboard();
  });
  elements.search.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && !elements.suggestions.hidden) {
      event.preventDefault();
      highlightSuggestion(state.activeSuggestion + 1);
    } else if (event.key === 'ArrowUp' && !elements.suggestions.hidden) {
      event.preventDefault();
      highlightSuggestion(state.activeSuggestion - 1);
    } else if (event.key === 'Enter' && !elements.suggestions.hidden && state.activeSuggestion >= 0) {
      event.preventDefault();
      chooseSuggestion(state.activeSuggestion);
    } else if (event.key === 'Escape') closeSuggestions();
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('#searchWrap')) closeSuggestions();
  });
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      elements.search.focus();
    }
  });
  setupResizeHandle();
}

function boot() {
  if (state.booted) return;
  state.booted = true;
  updateThresholdNote();
  bindControls();
  setupMap();
  loadBoundaryData();
  loadModelMetadata();
  loadScenarioData();
  if (state.dataSource === 'seoul') loadData();
  window.setInterval(() => {
    if (document.visibilityState !== 'hidden') loadData();
  }, config.refreshIntervalMs);
  window.setInterval(updateDataAge, 30000);
  window.setInterval(updateRefreshButton, 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden' && Number.isFinite(state.fetchedAt)
      && Date.now() / 1000 - state.fetchedAt > 300) {
      loadData();
    }
  });
}

if (!window.kakaoSdkFailed && window.kakao && window.kakao.maps && typeof window.kakao.maps.load === 'function') {
  try {
    window.kakao.maps.load(boot);
  } catch (error) {
    boot();
  }
} else {
  boot();
}