export interface SeedFranchise {
  code: string;
  name: string;
  shortName: string;
  city: string;
  homeVenue: string;
  primaryColor: string;
  secondaryColor: string;
  textColor: string;
}

export interface SeedPlayer {
  name: string;
  country: string;
  isOverseas: boolean;
  role: 'batter' | 'bowler' | 'all_rounder' | 'wicketkeeper';
  battingStyle: string;
  bowlingStyle: string;
  battingRating: number;
  bowlingRating: number;
  fieldingRating: number;
  overallRating: number;
  defaultFranchiseCode: string;
  seasonEligibility: string;
  basePriceLakhs: number;
  isCapped: boolean;
  historicalMatches: number;
  historicalRuns: number;
  historicalWickets: number;
  historicalSr: number;
  historicalEcon: number;
}

export const IPL_FRANCHISES: SeedFranchise[] = [
  {
    code: 'CSK',
    name: 'Chennai Super Kings',
    shortName: 'Chennai',
    city: 'Chennai',
    homeVenue: 'M. A. Chidambaram Stadium, Chennai',
    primaryColor: '#EAB308',
    secondaryColor: '#1E3A8A',
    textColor: '#0F172A',
  },
  {
    code: 'MI',
    name: 'Mumbai Indians',
    shortName: 'Mumbai',
    city: 'Mumbai',
    homeVenue: 'Wankhede Stadium, Mumbai',
    primaryColor: '#004BA0',
    secondaryColor: '#D4AF37',
    textColor: '#FFFFFF',
  },
  {
    code: 'RCB',
    name: 'Royal Challengers Bengaluru',
    shortName: 'Bengaluru',
    city: 'Bengaluru',
    homeVenue: 'M. Chinnaswamy Stadium, Bengaluru',
    primaryColor: '#B91C1C',
    secondaryColor: '#111827',
    textColor: '#FFFFFF',
  },
  {
    code: 'KKR',
    name: 'Kolkata Knight Riders',
    shortName: 'Kolkata',
    city: 'Kolkata',
    homeVenue: 'Eden Gardens, Kolkata',
    primaryColor: '#4C1D95',
    secondaryColor: '#D4AF37',
    textColor: '#FFFFFF',
  },
  {
    code: 'RR',
    name: 'Rajasthan Royals',
    shortName: 'Rajasthan',
    city: 'Jaipur',
    homeVenue: 'Sawai Mansingh Stadium, Jaipur',
    primaryColor: '#BE185D',
    secondaryColor: '#1E3A8A',
    textColor: '#FFFFFF',
  },
  {
    code: 'SRH',
    name: 'Sunrisers Hyderabad',
    shortName: 'Hyderabad',
    city: 'Hyderabad',
    homeVenue: 'Rajiv Gandhi Intl. Stadium, Hyderabad',
    primaryColor: '#EA580C',
    secondaryColor: '#18181B',
    textColor: '#FFFFFF',
  },
  {
    code: 'DC',
    name: 'Delhi Capitals',
    shortName: 'Delhi',
    city: 'New Delhi',
    homeVenue: 'Arun Jaitley Stadium, Delhi',
    primaryColor: '#1D4ED8',
    secondaryColor: '#DC2626',
    textColor: '#FFFFFF',
  },
  {
    code: 'PBKS',
    name: 'Punjab Kings',
    shortName: 'Punjab',
    city: 'Mullanpur',
    homeVenue: 'Maharaja Yadavindra Singh Stadium, Mullanpur',
    primaryColor: '#DC2626',
    secondaryColor: '#94A3B8',
    textColor: '#FFFFFF',
  },
  {
    code: 'GT',
    name: 'Gujarat Titans',
    shortName: 'Gujarat',
    city: 'Ahmedabad',
    homeVenue: 'Narendra Modi Stadium, Ahmedabad',
    primaryColor: '#0F2942',
    secondaryColor: '#C9A227',
    textColor: '#FFFFFF',
  },
  {
    code: 'LSG',
    name: 'Lucknow Super Giants',
    shortName: 'Lucknow',
    city: 'Lucknow',
    homeVenue: 'BRSABV Ekana Cricket Stadium, Lucknow',
    primaryColor: '#0284C7',
    secondaryColor: '#EA580C',
    textColor: '#FFFFFF',
  },
];

type PInput = [
  name: string,
  country: string,
  role: 'batter' | 'bowler' | 'all_rounder' | 'wicketkeeper',
  batStyle: string,
  bowlStyle: string,
  bat: number,
  bowl: number,
  field: number,
  franchise: string,
  base: number,
  capped?: boolean,
];

const RAW_PLAYERS: PInput[] = [
  // CSK (2026 post-mini-auction — traded in Sanju Samson; bought Prashant Veer, Kartik Sharma, Matt Henry, Rahul Chahar)
  ['Ruturaj Gaikwad', 'India', 'batter', 'Right-hand bat', 'Right-arm offbreak', 91, 28, 86, 'CSK', 200],
  ['Sanju Samson', 'India', 'wicketkeeper', 'Right-hand bat', 'None', 91, 20, 88, 'CSK', 200],
  ['MS Dhoni', 'India', 'wicketkeeper', 'Right-hand bat', 'Right-arm medium', 83, 20, 93, 'CSK', 200],
  ['Shivam Dube', 'India', 'all_rounder', 'Left-hand bat', 'Right-arm medium', 87, 58, 76, 'CSK', 200],
  ['Dewald Brevis', 'South Africa', 'batter', 'Right-hand bat', 'Right-arm legbreak', 83, 45, 84, 'CSK', 150],
  ['Ayush Mhatre', 'India', 'batter', 'Right-hand bat', 'Right-arm offbreak', 78, 28, 80, 'CSK', 75, false],
  ['Noor Ahmad', 'Afghanistan', 'bowler', 'Right-hand bat', 'Left-arm wrist-spin', 34, 88, 78, 'CSK', 150],
  ['Khaleel Ahmed', 'India', 'bowler', 'Right-hand bat', 'Left-arm fast-medium', 28, 84, 76, 'CSK', 150],
  ['Nathan Ellis', 'Australia', 'bowler', 'Right-hand bat', 'Right-arm fast-medium', 36, 85, 82, 'CSK', 150],
  ['Matt Henry', 'New Zealand', 'bowler', 'Right-hand bat', 'Right-arm fast-medium', 40, 86, 80, 'CSK', 150],
  ['Jamie Overton', 'England', 'all_rounder', 'Right-hand bat', 'Right-arm fast', 74, 79, 80, 'CSK', 150],
  ['Matthew Short', 'Australia', 'all_rounder', 'Right-hand bat', 'Right-arm offbreak', 82, 66, 82, 'CSK', 150],
  ['Akeal Hosein', 'West Indies', 'bowler', 'Left-hand bat', 'Slow left-arm orthodox', 54, 82, 82, 'CSK', 100],
  ['Rahul Chahar', 'India', 'bowler', 'Right-hand bat', 'Right-arm legbreak', 36, 82, 77, 'CSK', 100],
  ['Prashant Veer', 'India', 'all_rounder', 'Left-hand bat', 'Slow left-arm orthodox', 78, 76, 81, 'CSK', 100, false],
  ['Kartik Sharma', 'India', 'wicketkeeper', 'Right-hand bat', 'None', 79, 20, 82, 'CSK', 100, false],
  ['Anshul Kamboj', 'India', 'bowler', 'Right-hand bat', 'Right-arm medium-fast', 42, 78, 75, 'CSK', 50, false],
  ['Mukesh Choudhary', 'India', 'bowler', 'Left-hand bat', 'Left-arm medium-fast', 24, 77, 74, 'CSK', 50, false],
  ['Shreyas Gopal', 'India', 'bowler', 'Right-hand bat', 'Right-arm legbreak', 52, 78, 78, 'CSK', 50],
  ['Sarfaraz Khan', 'India', 'batter', 'Right-hand bat', 'Right-arm legbreak', 79, 22, 76, 'CSK', 75],

  // MI (2026 post-mini-auction — traded in Shardul Thakur, Sherfane Rutherford, Quinton de Kock, Mayank Markande)
  ['Jasprit Bumrah', 'India', 'bowler', 'Right-hand bat', 'Right-arm fast', 32, 98, 82, 'MI', 200],
  ['Suryakumar Yadav', 'India', 'batter', 'Right-hand bat', 'Right-arm offbreak', 95, 25, 88, 'MI', 200],
  ['Hardik Pandya', 'India', 'all_rounder', 'Right-hand bat', 'Right-arm medium-fast', 88, 85, 88, 'MI', 200],
  ['Rohit Sharma', 'India', 'batter', 'Right-hand bat', 'Right-arm offbreak', 91, 25, 81, 'MI', 200],
  ['Tilak Varma', 'India', 'batter', 'Left-hand bat', 'Right-arm offbreak', 89, 45, 86, 'MI', 150],
  ['Trent Boult', 'New Zealand', 'bowler', 'Right-hand bat', 'Left-arm fast-medium', 36, 90, 84, 'MI', 200],
  ['Quinton de Kock', 'South Africa', 'wicketkeeper', 'Left-hand bat', 'None', 87, 20, 86, 'MI', 200],
  ['Will Jacks', 'England', 'all_rounder', 'Right-hand bat', 'Right-arm offbreak', 85, 68, 84, 'MI', 150],
  ['Mitchell Santner', 'New Zealand', 'all_rounder', 'Left-hand bat', 'Slow left-arm orthodox', 68, 86, 88, 'MI', 150],
  ['Deepak Chahar', 'India', 'bowler', 'Right-hand bat', 'Right-arm medium-fast', 54, 84, 78, 'MI', 150],
  ['Ryan Rickelton', 'South Africa', 'wicketkeeper', 'Left-hand bat', 'None', 85, 20, 83, 'MI', 100],
  ['Shardul Thakur', 'India', 'all_rounder', 'Right-hand bat', 'Right-arm medium-fast', 64, 81, 79, 'MI', 150],
  ['Sherfane Rutherford', 'West Indies', 'batter', 'Left-hand bat', 'Right-arm medium-fast', 82, 46, 83, 'MI', 100],
  ['Naman Dhir', 'India', 'all_rounder', 'Right-hand bat', 'Right-arm offbreak', 81, 64, 82, 'MI', 75, false],
  ['Allah Ghazanfar', 'Afghanistan', 'bowler', 'Right-hand bat', 'Right-arm offbreak', 28, 82, 74, 'MI', 75],
  ['Mayank Markande', 'India', 'bowler', 'Right-hand bat', 'Right-arm legbreak', 30, 80, 76, 'MI', 75],
  ['Corbin Bosch', 'South Africa', 'all_rounder', 'Right-hand bat', 'Right-arm fast-medium', 68, 79, 80, 'MI', 75],
  ['Robin Minz', 'India', 'wicketkeeper', 'Left-hand bat', 'None', 74, 20, 77, 'MI', 30, false],
  ['Raj Bawa', 'India', 'all_rounder', 'Left-hand bat', 'Right-arm medium-fast', 69, 68, 78, 'MI', 30, false],

  // RCB (2026 post-mini-auction — defending champions; added Venkatesh Iyer, Jacob Duffy, Jordan Cox)
  ['Virat Kohli', 'India', 'batter', 'Right-hand bat', 'Right-arm medium', 96, 30, 91, 'RCB', 200],
  ['Rajat Patidar', 'India', 'batter', 'Right-hand bat', 'Right-arm offbreak', 89, 25, 85, 'RCB', 150],
  ['Josh Hazlewood', 'Australia', 'bowler', 'Left-hand bat', 'Right-arm fast-medium', 28, 92, 80, 'RCB', 200],
  ['Phil Salt', 'England', 'wicketkeeper', 'Right-hand bat', 'Right-arm medium', 90, 20, 85, 'RCB', 200],
  ['Venkatesh Iyer', 'India', 'all_rounder', 'Left-hand bat', 'Right-arm medium', 86, 62, 83, 'RCB', 150],
  ['Jitesh Sharma', 'India', 'wicketkeeper', 'Right-hand bat', 'None', 83, 20, 85, 'RCB', 100],
  ['Bhuvneshwar Kumar', 'India', 'bowler', 'Right-hand bat', 'Right-arm medium-fast', 46, 86, 80, 'RCB', 200],
  ['Krunal Pandya', 'India', 'all_rounder', 'Left-hand bat', 'Slow left-arm orthodox', 75, 83, 85, 'RCB', 150],
  ['Yash Dayal', 'India', 'bowler', 'Right-hand bat', 'Left-arm fast-medium', 26, 84, 76, 'RCB', 100, false],
  ['Tim David', 'Australia', 'batter', 'Right-hand bat', 'Right-arm offbreak', 86, 42, 83, 'RCB', 150],
  ['Devdutt Padikkal', 'India', 'batter', 'Left-hand bat', 'Right-arm offbreak', 82, 22, 81, 'RCB', 100],
  ['Romario Shepherd', 'West Indies', 'all_rounder', 'Right-hand bat', 'Right-arm fast-medium', 78, 76, 81, 'RCB', 100],
  ['Jacob Bethell', 'England', 'all_rounder', 'Left-hand bat', 'Slow left-arm orthodox', 82, 66, 84, 'RCB', 75],
  ['Jacob Duffy', 'New Zealand', 'bowler', 'Right-hand bat', 'Right-arm fast-medium', 28, 82, 76, 'RCB', 75],
  ['Jordan Cox', 'England', 'wicketkeeper', 'Right-hand bat', 'None', 80, 20, 82, 'RCB', 75],
  ['Nuwan Thushara', 'Sri Lanka', 'bowler', 'Right-hand bat', 'Right-arm fast-medium', 25, 82, 74, 'RCB', 100],
  ['Rasikh Salam', 'India', 'bowler', 'Right-hand bat', 'Right-arm medium-fast', 32, 81, 76, 'RCB', 75, false],
  ['Suyash Sharma', 'India', 'bowler', 'Right-hand bat', 'Right-arm legbreak', 24, 80, 75, 'RCB', 50, false],
  ['Swapnil Singh', 'India', 'all_rounder', 'Right-hand bat', 'Slow left-arm orthodox', 64, 74, 77, 'RCB', 50, false],

  // KKR (2026 post-mini-auction — record buys Cameron Green ₹25.2 Cr, Matheesha Pathirana ₹18 Cr, Mustafizur, Finn Allen, Tim Seifert, Rachin Ravindra)
  ['Cameron Green', 'Australia', 'all_rounder', 'Right-hand bat', 'Right-arm fast-medium', 89, 82, 86, 'KKR', 200],
  ['Matheesha Pathirana', 'Sri Lanka', 'bowler', 'Right-hand bat', 'Right-arm fast', 26, 91, 78, 'KKR', 200],
  ['Sunil Narine', 'West Indies', 'all_rounder', 'Left-hand bat', 'Right-arm offbreak', 85, 90, 82, 'KKR', 200],
  ['Rinku Singh', 'India', 'batter', 'Left-hand bat', 'Right-arm offbreak', 89, 28, 89, 'KKR', 150],
  ['Varun Chakaravarthy', 'India', 'bowler', 'Right-hand bat', 'Right-arm legbreak', 24, 92, 78, 'KKR', 200],
  ['Harshit Rana', 'India', 'bowler', 'Right-hand bat', 'Right-arm fast', 38, 87, 80, 'KKR', 150],
  ['Ajinkya Rahane', 'India', 'batter', 'Right-hand bat', 'Right-arm medium', 83, 22, 84, 'KKR', 150],
  ['Finn Allen', 'New Zealand', 'wicketkeeper', 'Right-hand bat', 'None', 85, 20, 82, 'KKR', 150],
  ['Tim Seifert', 'New Zealand', 'wicketkeeper', 'Right-hand bat', 'None', 83, 20, 83, 'KKR', 100],
  ['Rachin Ravindra', 'New Zealand', 'all_rounder', 'Left-hand bat', 'Slow left-arm orthodox', 84, 72, 86, 'KKR', 150],
  ['Mustafizur Rahman', 'Bangladesh', 'bowler', 'Left-hand bat', 'Left-arm fast-medium', 28, 86, 76, 'KKR', 200],
  ['Ramandeep Singh', 'India', 'all_rounder', 'Right-hand bat', 'Right-arm medium', 79, 66, 90, 'KKR', 75, false],
  ['Angkrish Raghuvanshi', 'India', 'batter', 'Right-hand bat', 'Slow left-arm orthodox', 82, 32, 83, 'KKR', 75, false],
  ['Rovman Powell', 'West Indies', 'batter', 'Right-hand bat', 'Right-arm medium-fast', 82, 48, 85, 'KKR', 150],
  ['Akash Deep', 'India', 'bowler', 'Right-hand bat', 'Right-arm fast-medium', 36, 83, 76, 'KKR', 100],
  ['Umran Malik', 'India', 'bowler', 'Right-hand bat', 'Right-arm fast', 24, 82, 74, 'KKR', 75],
  ['Vaibhav Arora', 'India', 'bowler', 'Right-hand bat', 'Right-arm medium-fast', 28, 82, 76, 'KKR', 75, false],
  ['Rahul Tripathi', 'India', 'batter', 'Right-hand bat', 'Right-arm medium', 81, 30, 82, 'KKR', 100],
  ['Manish Pandey', 'India', 'batter', 'Right-hand bat', 'Right-arm medium', 77, 22, 86, 'KKR', 75],

  // RR (2026 post-mini-auction — traded in Ravindra Jadeja, Sam Curran; bought Ravi Bishnoi ₹7.2 Cr, Adam Milne)
  ['Yashasvi Jaiswal', 'India', 'batter', 'Left-hand bat', 'Right-arm legbreak', 93, 30, 86, 'RR', 200],
  ['Ravindra Jadeja', 'India', 'all_rounder', 'Left-hand bat', 'Slow left-arm orthodox', 83, 87, 96, 'RR', 200],
  ['Sam Curran', 'England', 'all_rounder', 'Left-hand bat', 'Left-arm medium-fast', 79, 83, 84, 'RR', 200],
  ['Dhruv Jurel', 'India', 'wicketkeeper', 'Right-hand bat', 'None', 84, 20, 86, 'RR', 150],
  ['Riyan Parag', 'India', 'all_rounder', 'Right-hand bat', 'Right-arm legbreak', 86, 68, 87, 'RR', 150],
  ['Shimron Hetmyer', 'West Indies', 'batter', 'Left-hand bat', 'None', 85, 22, 86, 'RR', 150],
  ['Jofra Archer', 'England', 'bowler', 'Right-hand bat', 'Right-arm fast', 52, 90, 82, 'RR', 200],
  ['Ravi Bishnoi', 'India', 'bowler', 'Right-hand bat', 'Right-arm legbreak', 28, 88, 85, 'RR', 150],
  ['Sandeep Sharma', 'India', 'bowler', 'Right-hand bat', 'Right-arm medium-fast', 30, 85, 78, 'RR', 100],
  ['Tushar Deshpande', 'India', 'bowler', 'Left-hand bat', 'Right-arm medium-fast', 26, 82, 76, 'RR', 100],
  ['Nandre Burger', 'South Africa', 'bowler', 'Left-hand bat', 'Left-arm fast', 26, 83, 76, 'RR', 100],
  ['Adam Milne', 'New Zealand', 'bowler', 'Right-hand bat', 'Right-arm fast', 36, 83, 78, 'RR', 100],
  ['Donovan Ferreira', 'South Africa', 'wicketkeeper', 'Right-hand bat', 'Right-arm offbreak', 80, 42, 84, 'RR', 75],
  ['Vaibhav Suryavanshi', 'India', 'batter', 'Left-hand bat', 'Slow left-arm orthodox', 81, 28, 79, 'RR', 50, false],
  ['Shubham Dubey', 'India', 'batter', 'Left-hand bat', 'Right-arm offbreak', 77, 30, 79, 'RR', 50, false],
  ['Kwena Maphaka', 'South Africa', 'bowler', 'Left-hand bat', 'Left-arm fast', 24, 79, 76, 'RR', 50],
  ['Kuldeep Sen', 'India', 'bowler', 'Right-hand bat', 'Right-arm fast', 24, 79, 75, 'RR', 50, false],
  ['Yudhvir Singh', 'India', 'bowler', 'Right-hand bat', 'Right-arm medium-fast', 38, 76, 76, 'RR', 30, false],

  // SRH (2026 post-mini-auction — bought Liam Livingstone ₹13 Cr, retained core)
  ['Pat Cummins', 'Australia', 'bowler', 'Right-hand bat', 'Right-arm fast', 62, 91, 86, 'SRH', 200],
  ['Travis Head', 'Australia', 'batter', 'Left-hand bat', 'Right-arm offbreak', 94, 52, 86, 'SRH', 200],
  ['Heinrich Klaasen', 'South Africa', 'wicketkeeper', 'Right-hand bat', 'Right-arm offbreak', 93, 20, 86, 'SRH', 200],
  ['Abhishek Sharma', 'India', 'all_rounder', 'Left-hand bat', 'Slow left-arm orthodox', 91, 66, 85, 'SRH', 150],
  ['Liam Livingstone', 'England', 'all_rounder', 'Right-hand bat', 'Right-arm legbreak', 86, 73, 85, 'SRH', 200],
  ['Ishan Kishan', 'India', 'wicketkeeper', 'Left-hand bat', 'None', 87, 20, 85, 'SRH', 200],
  ['Nitish Kumar Reddy', 'India', 'all_rounder', 'Right-hand bat', 'Right-arm medium-fast', 85, 75, 86, 'SRH', 150],
  ['Brydon Carse', 'England', 'all_rounder', 'Right-hand bat', 'Right-arm fast', 65, 82, 80, 'SRH', 100],
  ['Kamindu Mendis', 'Sri Lanka', 'all_rounder', 'Left-hand bat', 'Right-arm offbreak', 79, 68, 82, 'SRH', 75],
  ['Jaydev Unadkat', 'India', 'bowler', 'Right-hand bat', 'Left-arm medium-fast', 42, 80, 77, 'SRH', 75],
  ['Eshan Malinga', 'Sri Lanka', 'bowler', 'Right-hand bat', 'Right-arm fast-medium', 24, 82, 76, 'SRH', 75],
  ['Shivam Mavi', 'India', 'bowler', 'Right-hand bat', 'Right-arm fast-medium', 44, 80, 79, 'SRH', 75],
  ['Aniket Verma', 'India', 'batter', 'Right-hand bat', 'Right-arm medium', 79, 25, 81, 'SRH', 50, false],
  ['Zeeshan Ansari', 'India', 'bowler', 'Right-hand bat', 'Right-arm legbreak', 24, 79, 75, 'SRH', 50, false],
  ['Harsh Dubey', 'India', 'all_rounder', 'Left-hand bat', 'Slow left-arm orthodox', 64, 78, 79, 'SRH', 50, false],
  ['Jack Edwards', 'Australia', 'all_rounder', 'Right-hand bat', 'Right-arm medium-fast', 72, 75, 80, 'SRH', 75],

  // DC (2026 post-mini-auction — traded in Nitish Rana; bought David Miller, Ben Duckett, Auqib Nabi Dar ₹8.4 Cr, Lungi Ngidi, Pathum Nissanka)
  ['KL Rahul', 'India', 'wicketkeeper', 'Right-hand bat', 'None', 92, 20, 86, 'DC', 200],
  ['Axar Patel', 'India', 'all_rounder', 'Left-hand bat', 'Slow left-arm orthodox', 85, 88, 88, 'DC', 200],
  ['Kuldeep Yadav', 'India', 'bowler', 'Left-hand bat', 'Left-arm wrist-spin', 36, 91, 80, 'DC', 200],
  ['Mitchell Starc', 'Australia', 'bowler', 'Left-hand bat', 'Left-arm fast', 48, 90, 82, 'DC', 200],
  ['Tristan Stubbs', 'South Africa', 'batter', 'Right-hand bat', 'Right-arm offbreak', 88, 48, 88, 'DC', 150],
  ['David Miller', 'South Africa', 'batter', 'Left-hand bat', 'Right-arm offbreak', 87, 22, 88, 'DC', 150],
  ['Nitish Rana', 'India', 'all_rounder', 'Left-hand bat', 'Right-arm offbreak', 83, 58, 81, 'DC', 150],
  ['Ben Duckett', 'England', 'wicketkeeper', 'Left-hand bat', 'None', 85, 20, 83, 'DC', 150],
  ['Pathum Nissanka', 'Sri Lanka', 'batter', 'Right-hand bat', 'None', 84, 20, 83, 'DC', 100],
  ['T Natarajan', 'India', 'bowler', 'Left-hand bat', 'Left-arm fast-medium', 24, 87, 77, 'DC', 200],
  ['Mukesh Kumar', 'India', 'bowler', 'Right-hand bat', 'Right-arm medium-fast', 24, 84, 76, 'DC', 150],
  ['Lungi Ngidi', 'South Africa', 'bowler', 'Right-hand bat', 'Right-arm fast-medium', 28, 84, 76, 'DC', 100],
  ['Kyle Jamieson', 'New Zealand', 'bowler', 'Right-hand bat', 'Right-arm fast-medium', 56, 84, 79, 'DC', 100],
  ['Auqib Nabi Dar', 'India', 'bowler', 'Right-hand bat', 'Right-arm fast-medium', 38, 82, 76, 'DC', 75, false],
  ['Abishek Porel', 'India', 'wicketkeeper', 'Left-hand bat', 'None', 82, 20, 82, 'DC', 75, false],
  ['Ashutosh Sharma', 'India', 'batter', 'Right-hand bat', 'Right-arm medium', 81, 28, 80, 'DC', 75, false],
  ['Dushmantha Chameera', 'Sri Lanka', 'bowler', 'Right-hand bat', 'Right-arm fast', 30, 81, 76, 'DC', 75],
  ['Sameer Rizvi', 'India', 'batter', 'Right-hand bat', 'Right-arm offbreak', 76, 30, 80, 'DC', 50, false],
  ['Karun Nair', 'India', 'batter', 'Right-hand bat', 'Right-arm offbreak', 79, 25, 80, 'DC', 50],
  ['Prithvi Shaw', 'India', 'batter', 'Right-hand bat', 'Right-arm offbreak', 80, 20, 77, 'DC', 75],

  // PBKS (2026 post-mini-auction — retained finalists core; added Cooper Connolly, Ben Dwarshuis, Mitchell Owen)
  ['Shreyas Iyer', 'India', 'batter', 'Right-hand bat', 'Right-arm legbreak', 91, 25, 87, 'PBKS', 200],
  ['Arshdeep Singh', 'India', 'bowler', 'Left-hand bat', 'Left-arm fast-medium', 30, 91, 80, 'PBKS', 200],
  ['Yuzvendra Chahal', 'India', 'bowler', 'Right-hand bat', 'Right-arm legbreak', 24, 90, 76, 'PBKS', 200],
  ['Marcus Stoinis', 'Australia', 'all_rounder', 'Right-hand bat', 'Right-arm medium', 85, 76, 84, 'PBKS', 200],
  ['Shashank Singh', 'India', 'all_rounder', 'Right-hand bat', 'Right-arm medium', 85, 58, 82, 'PBKS', 100, false],
  ['Prabhsimran Singh', 'India', 'wicketkeeper', 'Right-hand bat', 'None', 84, 20, 82, 'PBKS', 100, false],
  ['Priyansh Arya', 'India', 'batter', 'Left-hand bat', 'Right-arm offbreak', 82, 22, 81, 'PBKS', 75, false],
  ['Marco Jansen', 'South Africa', 'all_rounder', 'Right-hand bat', 'Left-arm fast', 70, 87, 84, 'PBKS', 150],
  ['Lockie Ferguson', 'New Zealand', 'bowler', 'Right-hand bat', 'Right-arm fast', 30, 85, 78, 'PBKS', 200],
  ['Nehal Wadhera', 'India', 'batter', 'Left-hand bat', 'Right-arm legbreak', 82, 32, 83, 'PBKS', 75, false],
  ['Azmatullah Omarzai', 'Afghanistan', 'all_rounder', 'Right-hand bat', 'Right-arm medium-fast', 79, 80, 82, 'PBKS', 100],
  ['Harpreet Brar', 'India', 'all_rounder', 'Left-hand bat', 'Slow left-arm orthodox', 64, 80, 80, 'PBKS', 75, false],
  ['Cooper Connolly', 'Australia', 'all_rounder', 'Left-hand bat', 'Slow left-arm orthodox', 78, 70, 82, 'PBKS', 75],
  ['Ben Dwarshuis', 'Australia', 'bowler', 'Left-hand bat', 'Left-arm fast-medium', 52, 82, 79, 'PBKS', 75],
  ['Mitchell Owen', 'Australia', 'all_rounder', 'Right-hand bat', 'Right-arm medium', 80, 62, 80, 'PBKS', 75],
  ['Xavier Bartlett', 'Australia', 'bowler', 'Right-hand bat', 'Right-arm fast-medium', 42, 82, 78, 'PBKS', 75],
  ['Vijaykumar Vyshak', 'India', 'bowler', 'Right-hand bat', 'Right-arm medium-fast', 28, 80, 77, 'PBKS', 50, false],
  ['Yash Thakur', 'India', 'bowler', 'Right-hand bat', 'Right-arm fast-medium', 24, 79, 75, 'PBKS', 50, false],
  ['Suryansh Shedge', 'India', 'all_rounder', 'Right-hand bat', 'Right-arm medium-fast', 73, 68, 79, 'PBKS', 30, false],

  // GT (2026 post-mini-auction — traded out Rutherford; added Harshal Patel, Jason Holder, Tom Banton, Luke Wood)
  ['Rashid Khan', 'Afghanistan', 'all_rounder', 'Right-hand bat', 'Right-arm legbreak', 72, 95, 90, 'GT', 200],
  ['Shubman Gill', 'India', 'batter', 'Right-hand bat', 'Right-arm offbreak', 92, 24, 87, 'GT', 200],
  ['Jos Buttler', 'England', 'wicketkeeper', 'Right-hand bat', 'None', 93, 20, 88, 'GT', 200],
  ['Sai Sudharsan', 'India', 'batter', 'Left-hand bat', 'Right-arm legbreak', 91, 28, 85, 'GT', 150],
  ['Mohammed Siraj', 'India', 'bowler', 'Right-hand bat', 'Right-arm fast', 28, 88, 79, 'GT', 200],
  ['Harshal Patel', 'India', 'bowler', 'Right-hand bat', 'Right-arm medium-fast', 54, 86, 80, 'GT', 200],
  ['Washington Sundar', 'India', 'all_rounder', 'Left-hand bat', 'Right-arm offbreak', 78, 83, 82, 'GT', 150],
  ['Prasidh Krishna', 'India', 'bowler', 'Right-hand bat', 'Right-arm fast', 26, 87, 76, 'GT', 150],
  ['Rahul Tewatia', 'India', 'all_rounder', 'Left-hand bat', 'Right-arm legbreak', 82, 68, 80, 'GT', 100, false],
  ['Shahrukh Khan', 'India', 'batter', 'Right-hand bat', 'Right-arm offbreak', 80, 42, 82, 'GT', 100, false],
  ['Glenn Phillips', 'New Zealand', 'all_rounder', 'Right-hand bat', 'Right-arm offbreak', 83, 66, 94, 'GT', 150],
  ['Jason Holder', 'West Indies', 'all_rounder', 'Right-hand bat', 'Right-arm medium-fast', 72, 82, 80, 'GT', 150],
  ['Tom Banton', 'England', 'wicketkeeper', 'Right-hand bat', 'None', 80, 20, 82, 'GT', 75],
  ['R Sai Kishore', 'India', 'bowler', 'Left-hand bat', 'Slow left-arm orthodox', 38, 84, 79, 'GT', 75],
  ['Luke Wood', 'England', 'bowler', 'Left-hand bat', 'Left-arm fast-medium', 32, 81, 76, 'GT', 75],
  ['Ishant Sharma', 'India', 'bowler', 'Right-hand bat', 'Right-arm fast-medium', 24, 79, 72, 'GT', 75],
  ['Anuj Rawat', 'India', 'wicketkeeper', 'Left-hand bat', 'None', 74, 20, 80, 'GT', 50, false],

  // LSG (2026 post-mini-auction — traded in Mohammed Shami, Arjun Tendulkar; bought Wanindu Hasaranga, Anrich Nortje, Josh Inglis)
  ['Rishabh Pant', 'India', 'wicketkeeper', 'Left-hand bat', 'None', 91, 20, 87, 'LSG', 200],
  ['Nicholas Pooran', 'West Indies', 'wicketkeeper', 'Left-hand bat', 'Right-arm offbreak', 92, 20, 88, 'LSG', 200],
  ['Mohammed Shami', 'India', 'bowler', 'Right-hand bat', 'Right-arm fast', 36, 90, 78, 'LSG', 200],
  ['Mitchell Marsh', 'Australia', 'all_rounder', 'Right-hand bat', 'Right-arm medium-fast', 88, 74, 83, 'LSG', 200],
  ['Aiden Markram', 'South Africa', 'batter', 'Right-hand bat', 'Right-arm offbreak', 86, 62, 89, 'LSG', 200],
  ['Wanindu Hasaranga', 'Sri Lanka', 'all_rounder', 'Right-hand bat', 'Right-arm legbreak', 68, 88, 84, 'LSG', 200],
  ['Anrich Nortje', 'South Africa', 'bowler', 'Right-hand bat', 'Right-arm fast', 26, 86, 76, 'LSG', 150],
  ['Josh Inglis', 'Australia', 'wicketkeeper', 'Right-hand bat', 'None', 85, 20, 86, 'LSG', 150],
  ['Mayank Yadav', 'India', 'bowler', 'Right-hand bat', 'Right-arm fast', 26, 87, 78, 'LSG', 150],
  ['Avesh Khan', 'India', 'bowler', 'Right-hand bat', 'Right-arm fast-medium', 30, 84, 76, 'LSG', 150],
  ['Ayush Badoni', 'India', 'batter', 'Right-hand bat', 'Right-arm offbreak', 82, 46, 82, 'LSG', 100, false],
  ['Abdul Samad', 'India', 'batter', 'Right-hand bat', 'Right-arm legbreak', 80, 44, 82, 'LSG', 75, false],
  ['Mohsin Khan', 'India', 'bowler', 'Left-hand bat', 'Left-arm fast-medium', 28, 83, 76, 'LSG', 100, false],
  ['Shahbaz Ahmed', 'India', 'all_rounder', 'Left-hand bat', 'Slow left-arm orthodox', 74, 79, 82, 'LSG', 100],
  ['Digvesh Rathi', 'India', 'bowler', 'Right-hand bat', 'Right-arm legbreak', 24, 82, 77, 'LSG', 50, false],
  ['M Siddharth', 'India', 'bowler', 'Right-hand bat', 'Slow left-arm orthodox', 26, 78, 75, 'LSG', 50, false],
  ['Matthew Breetzke', 'South Africa', 'batter', 'Right-hand bat', 'None', 79, 20, 81, 'LSG', 75],
  ['Arjun Tendulkar', 'India', 'all_rounder', 'Left-hand bat', 'Left-arm medium-fast', 52, 74, 75, 'LSG', 30, false],
];

function computeOverall(role: SeedPlayer['role'], bat: number, bowl: number, field: number): number {
  if (role === 'batter' || role === 'wicketkeeper') {
    return Math.round(bat * 0.8 + field * 0.15 + bowl * 0.05);
  }
  if (role === 'bowler') {
    return Math.round(bowl * 0.82 + field * 0.12 + bat * 0.06);
  }
  return Math.round(bat * 0.44 + bowl * 0.44 + field * 0.12);
}

export const IPL_PLAYERS: SeedPlayer[] = RAW_PLAYERS.map((p) => {
  const [name, country, role, battingStyle, bowlingStyle, bat, bowl, field, franchise, base, capped = true] = p;
  const overall = computeOverall(role, bat, bowl, field);
  const isOverseas = country !== 'India';
  // Reference simulation attributes (derived deterministically from rating tier, not claimed as live official API feeds)
  const matches = capped ? Math.round(25 + (overall - 68) * 3.8) : Math.round(4 + (overall - 60) * 1.1);
  const safeMatches = Math.max(4, matches);
  const runs =
    role === 'bowler'
      ? Math.round(safeMatches * (bat / 18))
      : Math.round(safeMatches * (14 + (bat - 65) * 0.85));
  const wickets =
    role === 'batter' || role === 'wicketkeeper'
      ? 0
      : Math.round(safeMatches * (role === 'bowler' ? 0.85 + (bowl - 72) * 0.03 : 0.35 + (bowl - 58) * 0.015));
  const sr = role === 'bowler' ? Number((95 + bat * 0.7).toFixed(1)) : Number((118 + (bat - 65) * 1.45).toFixed(1));
  const econ = role === 'batter' || role === 'wicketkeeper' ? 0 : Number((9.6 - (bowl - 60) * 0.065).toFixed(2));

  return {
    name,
    country,
    isOverseas,
    role,
    battingStyle,
    bowlingStyle,
    battingRating: bat,
    bowlingRating: bowl,
    fieldingRating: field,
    overallRating: overall,
    defaultFranchiseCode: franchise,
    seasonEligibility: '2026',
    basePriceLakhs: base,
    isCapped: capped,
    historicalMatches: safeMatches,
    historicalRuns: Math.max(0, runs),
    historicalWickets: Math.max(0, wickets),
    historicalSr: sr,
    historicalEcon: Math.max(5.8, econ),
  };
});

export const VENUE_CONDITIONS: Array<{
  venue: string;
  pitchType: 'batting' | 'balanced' | 'bowling' | 'spin';
  weather: 'clear' | 'humid' | 'dew' | 'overcast';
  dewFactor: number;
}> = [
  { venue: 'M. A. Chidambaram Stadium, Chennai', pitchType: 'spin', weather: 'humid', dewFactor: 0.25 },
  { venue: 'Wankhede Stadium, Mumbai', pitchType: 'batting', weather: 'dew', dewFactor: 0.55 },
  { venue: 'M. Chinnaswamy Stadium, Bengaluru', pitchType: 'batting', weather: 'clear', dewFactor: 0.35 },
  { venue: 'Eden Gardens, Kolkata', pitchType: 'balanced', weather: 'dew', dewFactor: 0.5 },
  { venue: 'Sawai Mansingh Stadium, Jaipur', pitchType: 'balanced', weather: 'clear', dewFactor: 0.2 },
  { venue: 'Rajiv Gandhi Intl. Stadium, Hyderabad', pitchType: 'batting', weather: 'clear', dewFactor: 0.3 },
  { venue: 'Arun Jaitley Stadium, Delhi', pitchType: 'batting', weather: 'dew', dewFactor: 0.4 },
  { venue: 'Maharaja Yadavindra Singh Stadium, Mullanpur', pitchType: 'bowling', weather: 'overcast', dewFactor: 0.35 },
  { venue: 'Narendra Modi Stadium, Ahmedabad', pitchType: 'balanced', weather: 'dew', dewFactor: 0.45 },
  { venue: 'BRSABV Ekana Cricket Stadium, Lucknow', pitchType: 'spin', weather: 'clear', dewFactor: 0.2 },
];
