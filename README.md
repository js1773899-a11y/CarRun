# Ovalrush

Online top-down racing for 2-3 players. Everyone opens the same link on their own phone or computer.

## Run it on your computer (to test)
1. Install Node.js 18 or newer.
2. In this folder run: `npm install` then `npm start`
3. Open http://localhost:3000 in two browser tabs. Create a room in one, join with the code in the other.

## Put it online with Render (free)
1. Upload this whole folder to a new GitHub repository.
2. On render.com: New > Web Service > connect that repository.
3. Settings: Build command `npm install`, Start command `npm start`, Instance type Free.
4. When it says Live, open your `.onrender.com` link. Share it with your friend.

Free Render services go to sleep after 15 minutes without traffic and take about a minute to wake up, so open the link a minute before you race.

## Change the game
- Number of laps: `LAPS` in `game.js`
- Top speed, acceleration, steering: the constants at the top of `game.js`
- Track size: `TRACK` in `game.js`
