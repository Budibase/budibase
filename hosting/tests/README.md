# Docker Image for Running Budibase Tests

## Overview

This image contains the basic setup for running

## Usage

- Build the Image
- Run the Container

### Build the Image

The guidance below is based on building the Budibase single image on Debian 11 and AlmaLinux 8. If you use another distro or OS you will need to amend the commands to suit.

#### Install Node and Yarn

Use the Node.js version pinned in [`.nvmrc`](../../.nvmrc), then enable Corepack to use the Yarn version pinned in `package.json`.

```sh
npm install -g corepack@0.36.0
corepack enable
```

#### Install Docker

```
apt install -y docker.io
```

#### Get the Code

Clone the Budibase repo

```
git clone https://github.com/Budibase/budibase.git
cd budibase
```

#### Setup Node

Node setup:

```
node ./hosting/scripts/setup.js
yarn
yarn build
```

#### Build Image

The following yarn command does some prep and then runs the docker build command:

```
yarn build:docker:dependencies
```
