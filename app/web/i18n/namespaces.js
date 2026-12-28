/**
 * Namespaces single-source-of-truth
 *
 * This file must be kept in CommonJS syntax (not Typescript or ES6) because it
 * is imported from the next-i18next.config.js that is executed as plain
 * NodeJS code.
 */
const AUTH = "auth";
const COMMUNITIES = "communities";
const CONNECTIONS = "connections";
const DASHBOARD = "dashboard";
const DONATIONS = "donations";
const GLOBAL = "global";
const LANDING = "landing";
const MESSAGES = "messages";
const MOD = "mod";
const NOTIFICATIONS = "notifications";
const PROFILE = "profile";
const PUBLIC_TRIPS = "publicTrips";
const SEARCH = "search";
const PRESS = "press";
const YEAR_RECAP = "yearRecap";

const NAMESPACES = [
  AUTH,
  COMMUNITIES,
  CONNECTIONS,
  DASHBOARD,
  DONATIONS,
  GLOBAL,
  LANDING,
  MESSAGES,
  MOD,
  NOTIFICATIONS,
  PRESS,
  PROFILE,
  PUBLIC_TRIPS,
  SEARCH,
  YEAR_RECAP,
];

module.exports = {
  AUTH,
  COMMUNITIES,
  CONNECTIONS,
  DASHBOARD,
  DONATIONS,
  GLOBAL,
  LANDING,
  MESSAGES,
  MOD,
  NOTIFICATIONS,
  PRESS,
  PROFILE,
  PUBLIC_TRIPS,
  SEARCH,
  YEAR_RECAP,
  NAMESPACES,
};
