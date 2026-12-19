import type {
  COURSE_OPTIONS,
  GENDER_VALUES,
  INDIAN_STATES,
  SEMESTER_OPTIONS,
  YEAR_OPTIONS,
} from "./profile-options";

export type CourseOption = (typeof COURSE_OPTIONS)[number];
export type YearOption = (typeof YEAR_OPTIONS)[number];
export type SemesterOption = (typeof SEMESTER_OPTIONS)[number];
export type GenderValue = (typeof GENDER_VALUES)[number];
export type IndianState = (typeof INDIAN_STATES)[number];
