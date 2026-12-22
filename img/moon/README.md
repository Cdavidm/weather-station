# Moon phase images

`moon-00.jpg` … `moon-59.jpg`: 60 frames, one per 1/60 of the synodic month (~11.8 h apart).
Frame *k* shows phase *k*/60 (0 = new, 15 = first quarter, 30 = full, 45 = last quarter).
`js/moon.js` shows `round(phase × 60) mod 60` for the current SunCalc phase.

Source: NASA Scientific Visualization Studio, *Moon Phase and Libration, 2027* (ID 5691),
"plain" 3840×2160 sequence; frames for the lunation of 8 Jan – 6 Feb 2027, cropped to a
2000 px square around the disk and resized to 1200 px. The imagery is rendered from Lunar
Reconnaissance Orbiter data (LROC WAC mosaic, LOLA elevation). Visualization: Ernie Wright;
science: Noah Petro (NASA/GSFC). NASA imagery, not copyrighted; credit NASA's Scientific
Visualization Studio.
