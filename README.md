# BPA-Goosechase / Scout

Photo scavenger hunt prototype. Local development uses anonymous browser profiles. The deployed site uses verified Cognito accounts. Use Node.js 24. From the repository root run `npm ci` on a fresh checkout, then `npm start`. Open http://127.0.0.1:3000 in a browser. Run `npm test` for isolated hunt and authentication tests.

## Try a hunt

1. Choose **Create a hunt**, enter a name and add one or more missions worth 1–1000 points each.
2. Copy the six-character code. Use **Join as player** or open a separate browser profile on this Mac and enter the code under **Join a hunt**.
3. Pick a nickname, choose **Add photo**, review the preview and submit. Each mission scores automatically once per player.
4. Return to **My hunts** and choose the host entry. Standings refresh every five seconds and rank by points, then completed missions. Exact ties share a rank. **Photos** opens submissions and **Missions** lets the host add more tasks.

## Local data and limitations

Express serves the web UI and API. SQLite stores hunts, players and JPEG submissions in data/hunts.sqlite. The browser resizes photos to at most 1600 pixels on the long edge and re-encodes them before uploading. Each browser profile stores access tokens in local storage, with one player per hunt. Clearing site data loses access. Anyone using the same browser profile can reopen its saved hunts.

## Scout on AWS

Visit the HTTPS URL from the Scout-Web stack output. Select **Create account**, enter an email and password on Cognito, and enter the emailed verification code. Use **Log in** to return or recover a password. My hunts follows the account across devices. Anyone who verifies an email can currently host or join with a code. Hosts can review submissions only in their own hunts. Use **Log out** before leaving a shared computer.

The production Procfile requires Cognito settings. Scout uses the authorization code flow with PKCE, a state check, a nonce, and a short-lived secure HttpOnly cookie. The server checks the ID token against the configured pool and app client. Passwords are entered only at Cognito. Local development does not connect to the production database.

### Deployment

* The Scout-Web stack uses infra/web.yaml for Cognito, CloudFront, and the Scout-web single-instance Node.js 24 Elastic Beanstalk environment in Ohio. CloudFront redirects viewer HTTP to HTTPS and disables caching. The origin uses HTTP restricted by the CloudFront prefix list and an origin header. Keep the origin key out of Git and logs.
* The BPA-Goosechase stack uses infra/scout.yaml. DeployTarget=Beanstalk directs the GitHub main pipeline to Scout-web. The predeploy hook runs tests and prepares /var/lib/scout. A code push does not update CloudFormation templates automatically.
* The original private EC2 instance is a separate fallback. DeployTarget=Private requires starting that instance. Its database is independent.

### Demo limits

Use sample data only. SQLite and uploaded photos survive ordinary in-place deployments on the same instance but can be lost on replacement or termination. Back up the database before infrastructure changes. Before classroom use, add durable storage, teacher approval, photo review and deletion policies, enforce upload limits per account, and secure the origin with TLS.
