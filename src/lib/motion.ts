// Gemensam rörelse för allt som fälls ut och ihop: svarar direkt på trycket, bromsar in mjukt, ingen
// studs. Brantare kurvor (t.ex. 0.32, 0.72, 0, 1) tar en femtedel av sträckan på en bild och ser hackiga ut.
// Samma kurva finns i Tailwind som `ease-smooth`.
export const SMOOTH: [number, number, number, number] = [0.3, 0.4, 0.2, 1]

/** Samma tid ut och ihop: annars gungar sidan när en lucka stängs medan en annan öppnas */
export const FOLD_S = 0.38

/** Kort och sektioner som flyttar sig när något ovanför dem ändras */
export const MOVE = { duration: FOLD_S, ease: SMOOTH }
