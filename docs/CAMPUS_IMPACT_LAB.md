# Campus Impact Lab

Open [DeleteLens](https://deletelens.vercel.app), choose **Campus Impact Lab** and open **Schema** to see all nine tables. Use **SQL editor** to preview one statement at a time. Select any table in the impact diagram to view row changes, then choose **Edit query** to try another case.

| Preview SQL | Expected result on the saved dataset |
|---|---|
| `DELETE FROM students WHERE id = 1;` | 7 removals across students, enrollments, grades and campus_cards. Two advising_notes rows keep their text and lose their student_id. |
| `DELETE FROM students WHERE id = 2;` | Two library loans block the delete. |
| `DELETE FROM students WHERE id = 4;` | One student with no dependencies. |
| `UPDATE students SET id = 101 WHERE id = 1;` | 6 updates across students, enrollments, advising_notes and campus_cards. Grades refer to enrollment IDs, so they stay unchanged. |
| `TRUNCATE students;` | Blocked by referencing tables. |
| `TRUNCATE students CASCADE;` | 27 rows across six tables. Courses, holidays and rooms remain untouched. |
| `DELETE FROM holidays WHERE id = 1;` | One independent row. |
| `SELECT * FROM rooms ORDER BY id;` | Three independent rooms. |

The dataset has four students, three courses, six enrollments, eight grades, four advising notes, two loans, three campus cards, three holidays and three rooms. All names are fictional. The change previews use temporary copies. CREATE and INSERT persist changes to this sandbox.
