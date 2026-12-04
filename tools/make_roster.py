#!/usr/bin/env python3
"""Builds server/roster/hostelA-roster.csv: two students per room, rooms 101-858 (floors 1-8, rooms 01-58).
Names are made up. Replace the file with the institute's real allocation (same columns) and redeploy.
Columns: name,email,room,password_hash   (password_hash stays empty until the institute supplies one; see tools/hash_password.js)"""
import csv, random, sys, os
random.seed(2024)
FIRST = """Aarav Aditya Abhay Abhinav Aman Amit Ankit Anmol Arjun Arnav Ashish Ayush Bhavesh Chirag Daksh Deepak Dev Dhruv Divyansh Gaurav Harsh Harshit Hitesh Ishaan Jatin Kabir Karan Kartik Keshav Kunal Lakshay Madhav Manav Mayank Mohit Naman Nikhil Nitin Parth Piyush Pranav Prateek Rahul Raj Rajat Ravi Rishabh Rohan Rohit Sahil Samar Sanjay Sarthak Shaurya Shivam Siddharth Sumit Tanmay Tarun Utkarsh Vaibhav Varun Vedant Vikas Vikram Vinay Vishal Yash Yuvraj Zubin
Aanya Aarohi Aditi Ahana Akanksha Alisha Amrita Ananya Anika Anjali Anushka Aparna Arya Avni Bhavya Chhavi Deepika Diya Esha Gargi Garima Gauri Ishita Isha Jhanvi Kavya Kiara Kritika Lavanya Mahima Mansi Meera Mehak Mira Muskan Myra Namita Naina Navya Neha Nidhi Nisha Pooja Prachi Pragya Prerna Priya Radhika Riya Rhea Ridhi Roshni Saanvi Sakshi Sanya Sara Shreya Shruti Simran Sneha Sonia Srishti Tanvi Tanya Trisha Vaani Vanya Vidhi Yamini Zoya""".split()
LAST = """Agarwal Ahuja Arora Bajaj Bansal Bedi Bhatia Chadha Chopra Dhawan Dua Garg Gill Goyal Grover Gupta Jain Kapoor Kashyap Khanna Kohli Kumar Lamba Mahajan Malhotra Mehra Mittal Narang Oberoi Pandey Puri Rana Sahni Sandhu Sethi Sharma Sidhu Singh Sood Tandon Thakur Tiwari Trivedi Uppal Verma Walia""".split()
used = set(); admins = {"nsingh1_be23", "akansal_be23"}
def email(first, last):
    base = first.lower()
    for cand in (base, base + last[0].lower(), base + last.lower()):
        if cand not in used and cand not in admins: used.add(cand); return cand + "@thapar.edu"
    n = 2
    while f"{base}{last.lower()}{n}" in used: n += 1
    used.add(f"{base}{last.lower()}{n}"); return f"{base}{last.lower()}{n}@thapar.edu"
names = [(f, l) for f in FIRST for l in LAST]; random.shuffle(names)
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server", "roster", "hostelA-roster.csv")
rows = []; it = iter(names)
for floor in range(1, 9):
    for n in range(1, 59):
        for _ in range(2):
            f, l = next(it); rows.append([f"{f} {l}", email(f, l), floor * 100 + n, ""])
with open(out, "w", newline="") as fh:
    w = csv.writer(fh); w.writerow(["name", "email", "room", "password_hash"]); w.writerows(rows)
print(len(rows), "students,", len(rows) // 2, "rooms ->", os.path.normpath(out))
