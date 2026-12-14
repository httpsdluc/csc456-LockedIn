"""Tests for github_metrics.summarize. Run: python -m unittest discover scripts/metrics"""
import io
import os
import sys
import unittest
import urllib.error
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import github_metrics  # noqa: E402
from github_metrics import parse_day, summarize, to_markdown  # noqa: E402


def pr(number, author, created, merged=None, state="open"):
    return {"number": number, "title": "PR %d" % number, "user": {"login": author},
            "created_at": created, "merged_at": merged,
            "state": "closed" if merged else state,
            "html_url": "https://github.com/o/r/pull/%d" % number}


def review(login, submitted, state="APPROVED", rid=1):
    return {"user": {"login": login}, "state": state, "submitted_at": submitted,
            "html_url": "https://github.com/o/r/pull/x#pullrequestreview-%d" % rid}


SINCE = parse_day("2026-11-10")
UNTIL = parse_day("2026-11-24")  # exclusive, so the sprint ends 11/23 (New York time)


class SummarizeTest(unittest.TestCase):
    def test_counts_prs_opened_or_merged_in_window(self):
        pulls = [
            pr(1, "ana", "2026-10-26T10:00:00Z", merged="2026-10-26T12:00:00Z"),  # before
            pr(2, "ben", "2026-10-26T10:00:00Z", merged="2026-11-12T12:00:00Z"),  # merged in
            pr(3, "ana", "2026-11-15T10:00:00Z"),                                 # opened in
            pr(4, "ben", "2026-11-24T05:00:00Z"),                                 # after (midnight NY)
        ]
        m = summarize(pulls, {}, SINCE, UNTIL)
        self.assertEqual([p["number"] for p in m["prs"]], [2, 3])
        self.assertEqual(m["merged_count"], 1)
        self.assertEqual(m["prs_without_review"], [2, 3])

    def test_skips_bots_self_reviews_pending_and_out_of_window(self):
        pulls = [pr(5, "ana", "2026-11-11T10:00:00Z")]
        reviews = {5: [
            review("ben", "2026-11-12T10:00:00Z"),
            review("ana", "2026-11-12T11:00:00Z", "COMMENTED"),          # self
            review("copilot-pull-request-reviewer", "2026-11-12T11:00:00Z"),
            review("dependabot[bot]", "2026-11-12T11:00:00Z"),
            review("cy", None, "PENDING"),
            review("cy", "2026-11-09T23:59:59Z"),                          # before
            review("cy", "2026-11-20T09:00:00Z", "CHANGES_REQUESTED"),
        ]}
        m = summarize(pulls, reviews, SINCE, UNTIL)
        self.assertEqual([(r["reviewer"], r["state"]) for r in m["reviews"]],
                         [("ben", "approved"), ("cy", "changes_requested")])
        self.assertEqual(m["reviews_per_pr"], 2.0)
        self.assertEqual(m["prs_without_review"], [])

    def test_review_on_older_pr_still_counts(self):
        pulls = [pr(1, "ana", "2026-10-26T10:00:00Z")]
        m = summarize(pulls, {1: [review("ben", "2026-11-15T10:00:00Z")]}, SINCE, UNTIL)
        self.assertEqual(m["pr_count"], 0)
        self.assertEqual(m["review_count"], 1)
        self.assertEqual(m["reviews_per_pr"], 0.0)  # no PRs in window, no divide by zero
        self.assertIn("ben", m["people"])

    def test_sprint_days_are_new_york_days(self):
        # Atif's approval on #38: 7:32 PM on 11/9 in New York, 00:32Z on 11/10.
        pulls = [pr(38, "diana", "2026-11-09T20:00:00Z"),
                 pr(39, "diana", "2026-11-24T04:30:00Z")]  # 11:30 PM on 11/23 in New York
        reviews = {38: [review("atif", "2026-11-10T00:32:00Z")]}
        m = summarize(pulls, reviews, SINCE, UNTIL)
        self.assertEqual(m["review_count"], 0)
        self.assertEqual([p["number"] for p in m["prs"]], [39])
        self.assertEqual((m["since"], m["until"]), ("2026-11-10", "2026-11-23"))

    def test_pr_reviewed_before_the_sprint_is_not_listed_as_unreviewed(self):
        pulls = [pr(3, "ana", "2026-11-01T10:00:00Z", merged="2026-11-12T10:00:00Z"),
                 pr(8, "ana", "2026-11-12T10:00:00Z")]
        reviews = {3: [review("ben", "2026-11-07T10:00:00Z")],
                   8: [review("ana", "2026-11-13T10:00:00Z", "COMMENTED")]}  # self-review only
        m = summarize(pulls, reviews, SINCE, UNTIL)
        self.assertEqual(m["prs_without_review"], [8])

    def test_counts_approvals_and_reviews_per_pr_in_window(self):
        pulls = [pr(1, "ana", "2026-10-26T10:00:00Z"),          # older PR
                 pr(40, "ana", "2026-11-11T10:00:00Z"),
                 pr(41, "ben", "2026-11-11T10:00:00Z")]
        reviews = {
            1: [review("ben", "2026-11-15T10:00:00Z")],
            40: [review("ben", "2026-11-12T10:00:00Z", "CHANGES_REQUESTED"),
                 review("ben", "2026-11-13T10:00:00Z", "APPROVED")],
        }
        m = summarize(pulls, reviews, SINCE, UNTIL)
        self.assertEqual(m["review_count"], 3)
        self.assertEqual(m["approval_count"], 2)
        self.assertEqual(m["reviews_per_pr"], 1.5)            # 3 reviews / 2 PRs
        self.assertEqual(m["reviews_per_pr_in_window"], 1.0)  # 2 on #40 / 2 PRs
        self.assertIn("3 (2 approvals)", to_markdown(m))

    def test_deleted_accounts_count_as_ghost(self):
        deleted = pr(9, "x", "2026-11-12T10:00:00Z")
        deleted["user"] = None
        gone_reviewer = review("x", "2026-11-13T10:00:00Z")
        gone_reviewer["user"] = None
        m = summarize([deleted], {9: [gone_reviewer, review("ben", "2026-11-13T10:00:00Z")]}, SINCE, UNTIL)
        self.assertEqual(m["prs"][0]["author"], "ghost")
        self.assertEqual([r["reviewer"] for r in m["reviews"]], ["ben"])

    def test_markdown_lists_each_person(self):
        pulls = [pr(7, "ana", "2026-11-11T10:00:00Z")]
        m = summarize(pulls, {7: [review("ben", "2026-11-12T10:00:00Z", rid=99)]}, SINCE, UNTIL)
        md = to_markdown(m)
        self.assertIn("2026-11-10 to 2026-11-23", md)
        self.assertIn("| ana | [#7](https://github.com/o/r/pull/7) (open) | none |", md)
        self.assertIn("pullrequestreview-99", md)


class MainTest(unittest.TestCase):
    def test_rate_limit_prints_a_hint_instead_of_a_traceback(self):
        err = urllib.error.HTTPError("https://api.github.com/x", 403, "rate limit exceeded", {}, None)
        with mock.patch.object(github_metrics, "get_json", side_effect=err), \
                mock.patch.dict(os.environ, {}, clear=True), \
                mock.patch("sys.stderr", new_callable=io.StringIO) as stderr:
            code = github_metrics.main(["--since", "2026-11-10", "--until", "2026-11-23"])
        self.assertEqual(code, 1)
        self.assertIn("GITHUB_TOKEN=$(gh auth token)", stderr.getvalue())


if __name__ == "__main__":
    unittest.main()
