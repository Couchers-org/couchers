import { Empty } from "google-protobuf/google/protobuf/empty_pb";
import wrappers from "google-protobuf/google/protobuf/wrappers_pb";
import {
  GetLiteUserReq,
  GetLiteUsersReq,
  GetUserReq,
  HostingStatus,
  LanguageAbility,
  MeetupStatus,
  NullableBoolValue,
  NullableStringValue,
  NullableUInt32Value,
  PingReq,
  RepeatedLanguageAbilityValue,
  RepeatedStringValue,
  UpdateProfileReq,
  User,
} from "proto/api_pb";
import { AuthReq } from "proto/auth_pb";

import client from "./client";
import { ProtoToJsTypes } from "./utils/types";

type RequiredUpdateProfileReq = Required<UpdateProfileReq.AsObject>;
type ProfileFormData = {
  [K in keyof RequiredUpdateProfileReq]: ProtoToJsTypes<RequiredUpdateProfileReq[K]>;
};

export type UpdateUserProfileData = Pick<
  ProfileFormData,
  | "name"
  | "city"
  | "hometown"
  | "lat"
  | "lng"
  | "radius"
  | "pronouns"
  | "occupation"
  | "education"
  | "aboutMe"
  | "thingsILike"
  | "hostingStatus"
  | "meetupStatus"
  | "languageAbilities"
  | "regionsVisited"
  | "regionsLived"
  | "additionalInformation"
>;

export type HostingPreferenceData = Omit<ProfileFormData, keyof UpdateUserProfileData | "gender">;

/**
 * Login user using password
 */
export async function passwordLogin(username: string, password: string, rememberDevice: boolean) {
  const req = new AuthReq();
  req.setUser(username);
  req.setPassword(password);
  req.setRememberDevice(rememberDevice);

  const res = await client.auth.authenticate(req);
  return res.toObject();
}

export async function getAuthState() {
  return (await client.auth.getAuthState(new Empty())).toObject();
}

/**
 * Returns User record of logged in user
 *
 * @returns {Promise<User.AsObject>}
 */
export async function getCurrentUser(): Promise<User.AsObject> {
  const req = new PingReq();

  const response = await client.api.ping(req);

  return response.getUser()!.toObject();
}

/**
 * Returns User record by Username or id
 *
 * @param {string} user
 * @returns {Promise<User.AsObject>}
 */
export async function getUser(user: string): Promise<User.AsObject> {
  const userReq = new GetUserReq();
  if (user) {
    userReq.setUser(user);
  }

  const response = await client.api.getUser(userReq);

  return response.toObject();
}

/**
 * Returns LiteUser record by Username or id
 *
 * @param {string} user
 * @returns {Promise<LiteUser.AsObject>}
 */
export async function getLiteUser(user: string) {
  const userReq = new GetLiteUserReq();
  if (user) {
    userReq.setUser(user);
  }

  const response = await client.api.getLiteUser(userReq);

  return response.toObject();
}

/** Returns LiteUsers by ids
 */
export async function getLiteUsers(userIdsOrUsernames: number[] | string[]) {
  const req = new GetLiteUsersReq();
  req.setUsersList(userIdsOrUsernames.map(String));

  const response = await client.api.getLiteUsers(req);

  return response.toObject();
}

/**
 * Updates just your hosting and/or meetup status, leaving the rest of the profile as it is
 */
export async function updateHostingAndMeetupStatus({
  hostingStatus,
  meetupStatus,
}: {
  hostingStatus?: HostingStatus;
  meetupStatus?: MeetupStatus;
}): Promise<Empty> {
  const req = new UpdateProfileReq();
  if (hostingStatus !== undefined) req.setHostingStatus(hostingStatus);
  if (meetupStatus !== undefined) req.setMeetupStatus(meetupStatus);
  return client.api.updateProfile(req);
}

/**
 * Updates user profile
 */
export async function updateProfile(profile: UpdateUserProfileData): Promise<Empty> {
  const req = new UpdateProfileReq();

  const name = new wrappers.StringValue().setValue(profile.name);
  const city = new wrappers.StringValue().setValue(profile.city);
  const hometown = new NullableStringValue().setValue(profile.hometown);
  const lat = new wrappers.DoubleValue().setValue(profile.lat);
  const lng = new wrappers.DoubleValue().setValue(profile.lng);
  const radius = new wrappers.DoubleValue().setValue(profile.radius);
  const pronouns = new NullableStringValue().setValue(profile.pronouns);
  const occupation = new NullableStringValue().setValue(profile.occupation);
  const education = new NullableStringValue().setValue(profile.education);
  const aboutMe = new NullableStringValue().setValue(profile.aboutMe);
  const thingsILike = new NullableStringValue().setValue(profile.thingsILike);
  const hostingStatus = profile.hostingStatus;
  const meetupStatus = profile.meetupStatus;

  const regionsVisited = new RepeatedStringValue().setValueList(profile.regionsVisited);
  const regionsLived = new RepeatedStringValue().setValueList(profile.regionsLived);
  const additionalInformation = new NullableStringValue().setValue(profile.additionalInformation);

  const languageAbilities = new RepeatedLanguageAbilityValue().setValueList(
    profile.languageAbilities.valueList.map((languageAbility) =>
      new LanguageAbility().setCode(languageAbility.code).setFluency(languageAbility.fluency),
    ),
  );

  req
    .setName(name)
    .setCity(city)
    .setHometown(hometown)
    .setLat(lat)
    .setLng(lng)
    .setRadius(radius)
    .setPronouns(pronouns)
    .setOccupation(occupation)
    .setEducation(education)
    .setLanguageAbilities(languageAbilities)
    .setAboutMe(aboutMe)
    .setThingsILike(thingsILike)
    .setHostingStatus(hostingStatus)
    .setMeetupStatus(meetupStatus)
    .setRegionsVisited(regionsVisited)
    .setRegionsLived(regionsLived)
    .setAdditionalInformation(additionalInformation);

  return client.api.updateProfile(req);
}

/** Changes only the hosting status, leaving the rest of the profile as it is */
export function updateHostingStatus(hostingStatus: HostingStatus) {
  return client.api.updateProfile(new UpdateProfileReq().setHostingStatus(hostingStatus));
}

/** Changes only the meetup status, leaving the rest of the profile as it is */
export function updateMeetupStatus(meetupStatus: MeetupStatus) {
  return client.api.updateProfile(new UpdateProfileReq().setMeetupStatus(meetupStatus));
}

export function updateHostingPreference(preferences: HostingPreferenceData) {
  const req = new UpdateProfileReq();

  const maxGuests = preferences.maxGuests
    ? new NullableUInt32Value().setValue(preferences.maxGuests).setIsNull(false)
    : new NullableUInt32Value().setIsNull(true);
  const lastMinute = new NullableBoolValue().setValue(preferences.lastMinute).setIsNull(false);
  const hasPets = new NullableBoolValue().setValue(preferences.hasPets).setIsNull(false);
  const acceptsPets = new NullableBoolValue().setValue(preferences.acceptsPets).setIsNull(false);
  const petDetails = new NullableStringValue().setValue(preferences.petDetails);
  const hasKids = new NullableBoolValue().setValue(preferences.hasKids).setIsNull(false);
  const acceptsKids = new NullableBoolValue().setValue(preferences.acceptsKids).setIsNull(false);
  const kidDetails = new NullableStringValue().setValue(preferences.kidDetails);
  const hasHousemates = new NullableBoolValue().setValue(preferences.hasHousemates).setIsNull(false);
  const housemateDetails = new NullableStringValue().setValue(preferences.housemateDetails);
  const wheelchairAccessible = new NullableBoolValue().setValue(preferences.wheelchairAccessible).setIsNull(false);
  const smokingAllowed = preferences.smokingAllowed;
  const smokesAtHome = new NullableBoolValue().setValue(preferences.smokesAtHome).setIsNull(false);
  const drinkingAllowed = new NullableBoolValue().setValue(preferences.drinkingAllowed).setIsNull(false);
  const drinksAtHome = new NullableBoolValue().setValue(preferences.drinksAtHome).setIsNull(false);
  const otherHostInfo = new NullableStringValue().setValue(preferences.otherHostInfo);
  const sleepingArrangement = preferences.sleepingArrangement;
  const sleepingDetails = new NullableStringValue().setValue(preferences.sleepingDetails);
  const area = new NullableStringValue().setValue(preferences.area);
  const houseRules = new NullableStringValue().setValue(preferences.houseRules);
  const parking = new NullableBoolValue().setValue(preferences.parking).setIsNull(false);
  const parkingDetails = preferences.parkingDetails;
  const campingOk = new NullableBoolValue().setValue(preferences.campingOk).setIsNull(false);
  const aboutPlace = new NullableStringValue().setValue(preferences.aboutPlace);

  req
    .setMaxGuests(maxGuests)
    .setLastMinute(lastMinute)
    .setHasPets(hasPets)
    .setAcceptsPets(acceptsPets)
    .setPetDetails(petDetails)
    .setHasKids(hasKids)
    .setAcceptsKids(acceptsKids)
    .setKidDetails(kidDetails)
    .setHasHousemates(hasHousemates)
    .setHousemateDetails(housemateDetails)
    .setWheelchairAccessible(wheelchairAccessible)
    .setSmokingAllowed(smokingAllowed)
    .setSmokesAtHome(smokesAtHome)
    .setDrinkingAllowed(drinkingAllowed)
    .setDrinksAtHome(drinksAtHome)
    .setOtherHostInfo(otherHostInfo)
    .setSleepingArrangement(sleepingArrangement)
    .setSleepingDetails(sleepingDetails)
    .setArea(area)
    .setHouseRules(houseRules)
    .setParking(parking)
    .setParkingDetails(parkingDetails)
    .setCampingOk(campingOk)
    .setAboutPlace(aboutPlace);

  return client.api.updateProfile(req);
}

/**
 * Logout user
 */
export function logout() {
  return client.auth.deauthenticate(new Empty());
}
