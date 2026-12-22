export const CAMPUS_ENTRANCE_VIDEO_SRC = "/campus-entrance.mp4";
export const CAMPUS_ENTRANCE_POSTER_SRC = "/img/campus-entrance-poster.webp";
export const CAMPUS_ENTRANCE_PLAYBACK_RATE = 1.35;
export const OPEN_CAMPUS_ENTRANCE_EVENT = "techkriti:open-entrance";

export function openCampusEntrance(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_CAMPUS_ENTRANCE_EVENT));
}
