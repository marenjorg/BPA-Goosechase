# BPA-Goosechase / Scout

Local photo scavenger hunt prototype. Use Node.js 24. From the repository root run `npm ci` on a fresh checkout, then `npm start`. Open http://127.0.0.1:3000 in a browser. Run `npm test` for an isolated two-player integration test.

## Try a hunt

1. Choose **Create a hunt**, enter a name and add one or more missions worth 1–1000 points each.
2. Copy the six-character code. Use **Join as player** or open a separate browser profile on this Mac and enter the code under **Join a hunt**.
3. Pick a nickname, choose **Add photo**, review the preview and submit. Each mission scores automatically once per player.
4. Return to **My hunts** and choose the host entry. Standings refresh every five seconds and rank by points, then completed missions. Exact ties share a rank. **Photos** opens submissions and **Missions** lets the host add more tasks.

## Local data and limitations

Express serves the web UI and API. SQLite stores hunts, players and JPEG submissions in data/hunts.sqlite. The browser resizes photos to at most 1600 pixels on the long edge and re-encodes them before uploading. Each browser profile stores access tokens in local storage, with one player per hunt. Clearing site data loses access. Anyone using the same browser profile can reopen its saved hunts.

Use sample photos only. This development server listens on loopback, so phones and other computers cannot join. There are no teacher accounts, password recovery, photo moderation, or automatic deletion. Before a classroom pilot, add authentication, upload validation, retention and deletion controls, and review school privacy requirements.

For a future AWS deployment, move structured data to PostgreSQL on RDS and photos to a private S3 bucket. Run the Express service behind HTTPS with managed secrets. No AWS resources are required or created here.

## AWS demo

The CloudFormation template in infra/scout.yaml expects a default VPC with outbound Internet and an existing GitHub connection. Main pushes trigger CodePipeline. The deployment script tests the release before switching the service, then checks the homepage. Review all changes before merging to main because deploy.sh runs as root.

The app listens on loopback. With an authorized AWS CLI profile and Session Manager plugin, substitute the instance ID from stack outputs and run

    aws ssm start-session --region us-east-2 --target INSTANCE_ID --document-name AWS-StartPortForwardingSession --parameters '{"portNumber":["3000"],"localPortNumber":["8080"]}'

Open http://127.0.0.1:8080 in your browser while the session is running. Data in /var/lib/scout survives deployments but is lost when the instance is replaced or terminated. Back up any needed data first. To retire the demo, empty the stack artifact bucket and delete the CloudFormation stack. The GitHub connection is managed separately.
