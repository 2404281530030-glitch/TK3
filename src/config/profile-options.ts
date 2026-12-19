// TEMPORARY: Course, year, and college suggestion lists move to database settings on Day 4.

export const INDIAN_STATES = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
  "Andaman and Nicobar Islands",
  "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi",
  "Jammu and Kashmir",
  "Ladakh",
  "Lakshadweep",
  "Puducherry",
] as const;

export const COURSE_OPTIONS = [
  "B.Tech",
  "BCA",
  "Polytechnic",
  "B.Pharma",
  "D.Pharma",
  "MBA",
  "MCA",
  "BBA",
  "M.Tech",
  "B.Sc",
  "M.Sc",
  "Diploma",
  "School",
  "Other",
] as const;

export const ACADEMIC_YEAR_OPTIONS = ["1st Year", "2nd Year", "3rd Year", "4th Year"] as const;

export const SEMESTER_OPTIONS = [
  "Semester 1",
  "Semester 2",
  "Semester 3",
  "Semester 4",
  "Semester 5",
  "Semester 6",
  "Semester 7",
  "Semester 8",
] as const;

export const SUGGESTED_BRANCHES = [
  "Computer Science & Engineering",
  "CSE (AI & ML)",
  "CSE (Data Science)",
  "Information Technology",
  "Electronics & Communication",
  "Electrical Engineering",
  "Mechanical Engineering",
  "Civil Engineering",
  "General",
] as const;

export const YEAR_OPTIONS = [
  "1st Year",
  "2nd Year",
  "3rd Year",
  "4th Year",
  "Semester 1",
  "Semester 2",
  "Semester 3",
  "Semester 4",
  "Semester 5",
  "Semester 6",
  "Semester 7",
  "Semester 8",
  "School Class 9",
  "School Class 10",
  "School Class 11",
  "School Class 12",
  "Other",
] as const;

export const GENDER_OPTIONS = [
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
  { value: "other", label: "Other" },
  { value: "prefer_not_to_say", label: "Prefer not to say" },
] as const;

export const GENDER_VALUES = ["male", "female", "other", "prefer_not_to_say"] as const;

export const SUGGESTED_COLLEGES = [
  "Kashi Institute of Technology, Varanasi",
  "IIT (BHU) Varanasi",
  "Banaras Hindu University (BHU), Varanasi",
  "Mahatma Gandhi Kashi Vidyapith (MGKVP), Varanasi",
  "United Institute of Technology, Prayagraj",
  "Motilal Nehru National Institute of Technology (MNNIT), Prayagraj",
  "Madan Mohan Malaviya University of Technology (MMMUT), Gorakhpur",
  "Kamla Nehru Institute of Technology (KNIT), Sultanpur",
  "Institute of Engineering and Technology (IET), Lucknow",
  "School of Management Sciences (SMS), Varanasi",
] as const;
