# Deceive

One page to share your screen, with sound, with friends. Talk on TeamSpeak and watch here. (It used to be called Screen share room; the address stays the same.)

- Open the page. The room name is in the link (`…/#yourroom`), so sending the link is the invite.
- Press **Share my screen** and pick a screen, window or tab in the browser's picker. Tick the audio box to send sound.
- Everyone who opens the same link sees every screen being shared in the room.

Video goes straight between browsers (WebRTC). It uses the [VDO.Ninja SDK](https://github.com/steveseguin/ninjasdk) (MPL-2.0), loaded from jsDelivr, and VDO.Ninja's free signaling servers. The room name also works as the room's password, so pick one nobody can guess (the refresh button makes a random one).

Files: `index.html`, `style.css`, `app.js`. No build step.
