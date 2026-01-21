const express = require('express');
const cors = require('cors');
const path = require('path');
const multer = require('multer');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
// Increase body size limits to avoid 413 errors when sending larger JSON payloads
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// ---- Data Layer -----------------------------------------------------------
// Internal structure is similar to games-management mockData and assets/games.json

// Try to load initial data from a local games.json file inside ./data (works on Render too)
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const GAMES_JSON_PATH = path.join(DATA_DIR, 'games.json');

let categoriesStore = {}; // Record<categoryId, { title, key?, lang?, specialScore?, games: [] }>

function ensureDataDir() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch (err) {
    console.error('Failed to ensure data directory exists:', err.message);
  }
}

function loadInitialData() {
  try {
    ensureDataDir();
    if (fs.existsSync(GAMES_JSON_PATH)) {
      const raw = fs.readFileSync(GAMES_JSON_PATH, 'utf8');
      const json = JSON.parse(raw || '{}');
      if (json && json.categories && typeof json.categories === 'object') {
        categoriesStore = json.categories;
        console.log(
          `Loaded ${Object.keys(categoriesStore).length} categories from ${GAMES_JSON_PATH}`
        );
        return;
      }
    }
  } catch (err) {
    console.error('Failed to load initial games data:', err.message);
  }

  // Fallback to empty structure
  categoriesStore = {};
  console.log('Starting with empty categories store');
}

loadInitialData();

// Path to save updated games data
const SAVE_GAMES_PATH = GAMES_JSON_PATH;

// Function to save categoriesStore back to games.json
function saveGamesData() {
  try {
    const dataToSave = {
      categories: categoriesStore
    };
    const jsonString = JSON.stringify(dataToSave, null, 4); // Pretty print with 4 spaces
    fs.writeFileSync(SAVE_GAMES_PATH, jsonString, 'utf8');
    console.log(`Games data saved to ${SAVE_GAMES_PATH}`);
    return true;
  } catch (err) {
    console.error('Failed to save games data:', err.message);
    return false;
  }
}

function getCategoriesArray() {
  return Object.entries(categoriesStore).map(([id, cat]) => ({
    id,
    ...cat,
  }));
}

// ---- API Helpers ----------------------------------------------------------

function validateCategoryId(id) {
  if (!id || typeof id !== 'string') {
    return 'Category id is required';
  }
  return null;
}

function validateGamePayload(body) {
  if (!body.category) return 'category is required';
  if (!body.gameName) return 'gameName is required';
  if (!body.url && !body.url_en)
    return 'At least one of url or url_en is required';
  if (!body.previewImg) return 'previewImg is required';
  return null;
}

// ---- Categories API -------------------------------------------------------

app.get('/api/categories', (req, res) => {
  res.json(getCategoriesArray());
});

// Endpoint for Active Head - returns data in games.json format
app.get('/api/games-data', (req, res) => {
  // Return in the same format as assets/games.json: { categories: { ... } }
  res.json({ categories: categoriesStore });
});

app.get('/api/categories/:id', (req, res) => {
  const { id } = req.params;
  const cat = categoriesStore[id];
  if (!cat) {
    return res.status(404).json({ message: 'הקטגוריה לא נמצאה' });
  }
  res.json({ id, ...cat });
});

app.post('/api/categories', (req, res) => {
  const data = req.body;

  if (!data.id) {
    return res.status(400).json({ message: 'id is required' });
  }
  if (categoriesStore[data.id]) {
    return res
      .status(400)
      .json({ message: 'קטגוריה עם מזהה זה כבר קיימת' });
  }

  categoriesStore[data.id] = {
    title: data.title,
    key: data.key,
    lang: data.lang || undefined,
    specialScore: data.specialScore || undefined,
    games: [],
  };

  // Save to games.json file
  saveGamesData();

  res.status(201).json({ id: data.id, ...categoriesStore[data.id] });
});

app.put('/api/categories/:id', (req, res) => {
  const { id } = req.params;
  const data = req.body;

  const cat = categoriesStore[id];
  if (!cat) {
    return res.status(404).json({ message: 'הקטגוריה לא נמצאה' });
  }

  const existingGames = cat.games || [];
  categoriesStore[id] = {
    ...cat,
    title: data.title || cat.title,
    key: data.key || cat.key,
    lang:
      data.lang !== undefined
        ? data.lang || undefined
        : cat.lang,
    specialScore:
      data.specialScore !== undefined
        ? data.specialScore || undefined
        : cat.specialScore,
    games: existingGames,
  };

  // Save to games.json file
  saveGamesData();

  res.json({ id, ...categoriesStore[id] });
});

app.delete('/api/categories/:id', (req, res) => {
  const { id } = req.params;
  const cat = categoriesStore[id];
  if (!cat) {
    return res.status(404).json({ message: 'הקטגוריה לא נמצאה' });
  }
  if (cat.games && cat.games.length > 0) {
    return res
      .status(400)
      .json({ message: 'לא ניתן למחוק קטגוריה עם משחקים' });
  }

  delete categoriesStore[id];
  
  // Save to games.json file
  saveGamesData();
  
  res.status(204).end();
});

// ---- Games API ------------------------------------------------------------

app.get('/api/games/:category', (req, res) => {
  const { category } = req.params;
  const cat = categoriesStore[category];
  if (!cat) {
    return res.status(404).json({ message: 'הקטגוריה לא נמצאה' });
  }
  res.json(cat.games || []);
});

app.post('/api/games', (req, res) => {
  const data = req.body;

  const error = validateGamePayload(data);
  if (error) {
    return res.status(400).json({ message: error });
  }

  const cat = categoriesStore[data.category];
  if (!cat) {
    return res.status(404).json({ message: 'הקטגוריה לא נמצאה' });
  }

  const slug =
    data.key ||
    `games.${data.category}.${generateSlug(data.gameName)}`;

  if (cat.games.some((g) => g.key === slug)) {
    return res
      .status(400)
      .json({ message: 'משחק עם מפתח זה כבר קיים' });
  }

  const newGame = {
    url: data.url,
    url_en: data.url_en,
    previewImg: data.previewImg,
    gameName: data.gameName,
    key: slug,
    lang: data.lang || undefined,
  };

  cat.games.push(newGame);
  
  // Save to games.json file
  saveGamesData();
  
  res.status(201).json(newGame);
});

app.put('/api/games/:category/:gameKey', (req, res) => {
  const { category, gameKey } = req.params;
  const data = req.body;

  const cat = categoriesStore[category];
  if (!cat) {
    return res.status(404).json({ message: 'הקטגוריה לא נמצאה' });
  }

  const gameIndex = (cat.games || []).findIndex(
    (g) => g.key === gameKey
  );
  if (gameIndex === -1) {
    return res.status(404).json({ message: 'המשחק לא נמצא' });
  }

  const game = cat.games[gameIndex];
  cat.games[gameIndex] = {
    ...game,
    url: data.url || game.url,
    url_en:
      data.url_en !== undefined ? data.url_en : game.url_en,
    previewImg: data.previewImg || game.previewImg,
    gameName: data.gameName || game.gameName,
    lang:
      data.lang !== undefined
        ? data.lang || undefined
        : game.lang,
  };

  // Save to games.json file
  saveGamesData();
  
  res.json(cat.games[gameIndex]);
});

app.delete('/api/games/:category/:gameKey', (req, res) => {
  const { category, gameKey } = req.params;
  const cat = categoriesStore[category];
  if (!cat) {
    return res.status(404).json({ message: 'הקטגוריה לא נמצאה' });
  }

  const idx = (cat.games || []).findIndex(
    (g) => g.key === gameKey
  );
  if (idx === -1) {
    return res.status(404).json({ message: 'המשחק לא נמצא' });
  }

  cat.games.splice(idx, 1);
  
  // Save to games.json file
  saveGamesData();
  
  res.status(204).end();
});

// ---- Upload API (Preview Images) -----------------------------------------

// For now we only simulate upload and return a path; actual file storage can be added later.
const upload = multer({ storage: multer.memoryStorage() });

app.post(
  '/api/upload/preview',
  upload.single('image'),
  (req, res) => {
    if (!req.file) {
      return res
        .status(400)
        .json({ message: 'No image file provided' });
    }

    const originalName = req.file.originalname || 'image.jpg';
    const safeName = originalName.replace(/[^a-zA-Z0-9.-]/g, '_');
    const subfolder = req.query.subfolder
      ? String(req.query.subfolder).replace(/[^a-zA-Z0-9/_-]/g, '')
      : '';

    const pathPrefix = subfolder ? `${subfolder}/` : '';
    const imagePath = `${pathPrefix}${safeName}`;

    // NOTE: Currently not saving the file; just returning a virtual path.
    res.json({ path: imagePath });
  }
);

// ---- Utility Functions ----------------------------------------------------

function generateSlug(text) {
  return (
    text
      .toLowerCase()
      // remove hebrew characters
      .replace(/[\u0590-\u05FF]/g, '')
      .replace(/\s+/g, '_')
      .replace(/[^a-z0-9_]/g, '')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '') || `game_${Date.now()}`
  );
}

// ---- Start Server ---------------------------------------------------------

app.listen(PORT, () => {
  console.log(`Management server listening on http://localhost:${PORT}`);
});

