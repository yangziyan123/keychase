export const DEFAULT_DIFFICULTY = "normal";

export const DIFFICULTIES = {
  easy: {
    label: "简单",
    startLead: 24,
    rewardWindow: 7,
    speeds: { baseSpeed: 3.5, maxSpeed: 13.5, deceleration: 2, policeStartSpeed: 4, policeAcceleration: .22 },
    en: { boost: .6, brakeDelay: .6 },
    zh: { boost: 2.3, brakeDelay: 2.9, deceleration: 1.2 },
  },
  normal: {
    label: "普通",
    startLead: 16,
    rewardWindow: 5,
    speeds: { baseSpeed: 3, maxSpeed: 13, deceleration: 2.5, policeStartSpeed: 4.5, policeAcceleration: .3 },
    en: { boost: .5, brakeDelay: .35 },
    zh: { boost: 1.5, brakeDelay: 2.15, deceleration: 1.6 },
  },
  hard: {
    label: "困难",
    startLead: 12,
    rewardWindow: 4,
    speeds: { baseSpeed: 3, maxSpeed: 13, deceleration: 2.8, policeStartSpeed: 5, policeAcceleration: .4 },
    en: { boost: .5, brakeDelay: .25 },
    zh: { boost: 1.4, brakeDelay: 1.85, deceleration: 1.8 },
  },
};
