# Ovalrush 3D: Monza-style circuit

Online 3D racing for 2-3 players (chase-camera view, built with Three.js).
The circuit is a simplified, scaled layout inspired by Monza: main straight, Variante del Rettifilo,
Curva Grande, Variante della Roggia, the two Lesmo corners, Variante Ascari and the Parabolica.
It is not survey-accurate.

## Run it on your computer (to test)
1. Install Node.js 18 or newer.
2. In this folder run: `npm install` then `npm start`
3. Open http://localhost:3000 in two browser tabs. Create a room in one, join with the code in the other.

## Put it online with Render (free)
1. Upload this whole folder to a GitHub repository (`index.html` must be inside the `public` folder).
2. On render.com: New > Web Service > connect that repository.
3. Build command `npm install`, Start command `npm start`, Instance type Free.

Free Render services sleep after 15 minutes without traffic and take about a minute to wake up.

## Updating from the oval version
Replace `game.js`, `server.js` and `public/index.html`. `package.json` is unchanged.

## Change the game
- Laps: `LAPS` in `game.js`
- Track layout: the corner and straight lengths at the top of `buildCentreline()` in `game.js`
- Top speed, acceleration, steering: constants in `game.js`
